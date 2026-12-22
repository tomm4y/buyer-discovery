from playwright.async_api import Page, async_playwright, TimeoutError as PlaywrightTimeoutError
import json, os, re
from typing import Callable
import asyncio

# absolute path so it works no matter which folder the script is started from
AUTH_STATE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "google_auth", "auth_state.json")

# on_event(kind, place_id, message, data)
#   kind: "log" | "business_start" | "business_done" | "business_error"
#   the dashboard uses these to show live progress; without a callback they're printed
EventCallback = Callable[[str, str | None, str, dict], None]

class Scraper:
    def __init__(self, headless=True, on_event: EventCallback | None = None):
        self.headless = headless
        self._playwright = None
        self.browser = None
        self.on_event = on_event

    def _emit(self, kind: str, place_id: str | None, message: str, data: dict | None = None):
        if self.on_event:
            self.on_event(kind, place_id, message, data or {})
        else:
            print(message)

    async def start(self):
        self._playwright = await async_playwright().start()
        self.browser = await self._playwright.chromium.launch(headless=self.headless, channel="chrome")

    async def close(self):
        if self.browser:
            await self.browser.close()
        if self._playwright:
            await self._playwright.stop()

    async def _new_page(self) -> Page:
        context_kwargs = {
            "user_agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/128.0.0.0 Safari/537.36"
            )
        }
        if os.path.exists(AUTH_STATE_PATH):
            context_kwargs["storage_state"] = AUTH_STATE_PATH

        context = await self.browser.new_context(**context_kwargs)
        page = await context.new_page()
        return page

    def save_reviews(self, reviews: list[dict], batch_name: str, output_dir: str) -> str:
        os.makedirs(output_dir, exist_ok=True)
        output_path = os.path.join(output_dir, f"{batch_name}.json")
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(reviews, f, indent=2, ensure_ascii=False)
        return output_path

    async def scrape_lowest_reviews(
        self, place_id: str, min_text_len: int = 20
    ) -> list[dict]:

        # each call gets its own context/page
        page = await self._new_page()

        try:
            # open url
            url = f"https://www.google.com/maps/place/?q=place_id:{place_id}"
            await page.goto(url)
            await page.wait_for_timeout(1000)
            self._emit("log", place_id, f"[{place_id}] Went to url")

            # reload page to fix reviews tab not showing up sometimes
            await page.reload()
            await page.wait_for_timeout(400)

            # navigate to reviews section and click review tab
            reviews_tab = page.locator('button[role="tab"]:has-text("Reviews")').first
            await reviews_tab.click()
            await page.wait_for_timeout(500)

            # click the sort button
            sort_button = page.get_by_role("button", name="Sort reviews")
            await sort_button.click()
            await page.wait_for_timeout(500)

            # select "Lowest rating" from the menu
            lowest_option = page.get_by_role("menuitemradio", name="Lowest rating")
            await lowest_option.click()

            # wait for the first review card instead of a fixed sleep under
            # concurrency the list can take much longer than 2s to render
            try:
                await page.wait_for_selector("div.jftiEf", timeout=15000)
            except PlaywrightTimeoutError:
                self._emit("business_done", place_id, f"[{place_id}] no review cards rendered after sorting",
                           {"processed": 0, "kept": 0, "skipped": 0, "stop_reason": "no review cards rendered"})
                return []
            await page.wait_for_timeout(1000)

            extracted_reviews = []
            processed_count = 0
            skipped_count = 0
            stop_scraping = False
            stop_reason = "no more reviews to load"

            scroll_js = """
                const card = document.querySelector('div.jftiEf');
                if (card) {
                    let parent = card.parentElement;
                    while (parent) {
                        const overflow = window.getComputedStyle(parent).overflowY;
                        if (overflow === 'auto' || overflow === 'scroll') {
                            parent.scrollTop = parent.scrollHeight;
                            break;
                        }
                        parent = parent.parentElement;
                    }
                }
            """

            while not stop_scraping:
                cards = page.locator("div.jftiEf")
                total_cards = await cards.count()

                if processed_count >= total_cards:
                    # caught up to everything loaded so far -> scroll for more
                    await page.evaluate(scroll_js)
                    await page.wait_for_timeout(2000)

                    new_total = await page.locator("div.jftiEf").count()
                    if new_total == total_cards:
                        break
                    continue

                card = cards.nth(processed_count)
                card_index = processed_count
                processed_count += 1

                rating_el = card.locator("span.kvMYJc[aria-label*='star']").first
                aria_label = await rating_el.get_attribute("aria-label") or ""
                match = re.search(r"(\d+)\s*star", aria_label)

                if not match:
                    self._emit("log", place_id, f"[{place_id}] card {card_index}: could not parse rating from '{aria_label}', skipping")
                    skipped_count += 1
                    continue
                rating = int(match.group(1))

                if rating >= 4:
                    self._emit("log", place_id, f"[{place_id}] card {card_index}: rating = {rating}, stopping (sorted by lowest rating)")
                    stop_scraping = True
                    stop_reason = "reached 4-star reviews"
                    break

                # expand truncated text if a more button is present
                more_button = card.locator('button.w8nwRe[aria-label="See more"]')
                if await more_button.count() > 0:
                    text_el = card.locator("span.wiI7pd").first
                    before_text = (await text_el.inner_text()).strip() if await text_el.count() > 0 else ""
                    await more_button.first.click()
                    # poll from the Python side until the text actually changes,
                    # rather than reading it immediately (avoids the expand race
                    # condition) or passing a fragile ElementHandle into JS
                    for _ in range(15):
                        await page.wait_for_timeout(200)
                        if await text_el.count() == 0:
                            break
                        current_text = (await text_el.inner_text()).strip()
                        if current_text != before_text:
                            break

                text_el = card.locator("span.wiI7pd").first
                review_text = (await text_el.inner_text()).strip() if await text_el.count() > 0 else ""

                status = "kept"
                if len(review_text) < min_text_len:
                    status = "skip text too short"
                    skipped_count += 1
                else:
                    extracted_reviews.append({"place_id": place_id, "text": review_text, "rating": rating})

                self._emit("log", place_id, f"[{place_id}] card {card_index}: rating = {rating}, chars={len(review_text)} -> {status}",
                           {"processed": processed_count, "kept": len(extracted_reviews), "skipped": skipped_count})

            self._emit("business_done", place_id, f"[{place_id}] Processed {processed_count} reviews, kept {len(extracted_reviews)}",
                       {"processed": processed_count, "kept": len(extracted_reviews), "skipped": skipped_count, "stop_reason": stop_reason})
            return extracted_reviews
        finally:
            await page.context.close()

    async def scrape_many(self, place_ids: list[str], max_concurrent: int = 5, min_text_len: int = 20) -> list[dict]:
        semaphore = asyncio.Semaphore(max_concurrent)

        async def scrape_with_limit(place_id: str) -> list[dict]:
            async with semaphore:
                self._emit("business_start", place_id, f"[{place_id}] started scraping")
                try:
                    return await self.scrape_lowest_reviews(place_id, min_text_len=min_text_len)
                except asyncio.CancelledError:
                    raise
                except Exception as e:
                    # one business failing (page layout changed, timeout...) shouldn't kill the whole batch
                    self._emit("business_error", place_id, f"[{place_id}] failed: {type(e).__name__}: {e}",
                               {"error": f"{type(e).__name__}: {e}"})
                    return []

        results = await asyncio.gather(*(scrape_with_limit(pid) for pid in place_ids))
        return [review for batch in results for review in batch]


async def main():
    # ChIJ04BEo86eToYRqwz0Zes0tuk long reviews
    # ChIJu-ibN-ggTIYRzjdBjsZXpZM short reviews
    place_ids = ["ChIJu-ibN-ggTIYRzjdBjsZXpZM", "ChIJ04BEo86eToYRqwz0Zes0tuk"]

    scraper = Scraper(headless=False)
    await scraper.start()

    all_reviews = await scraper.scrape_many(place_ids, max_concurrent=5)
    
    await scraper.close()

    zipcode = "75080"
    business_type = "law firm"
    batch_name = f"{zipcode}_{business_type}".replace(" ", "_")
    saved = scraper.save_reviews(all_reviews, batch_name, "cleaned_data")
    print("Saved reviews to: " + saved)

if __name__ == "__main__":
    asyncio.run(main())
