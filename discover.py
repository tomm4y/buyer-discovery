import os
from typing import Callable
from dotenv import load_dotenv
import googlemaps
import math
import time

load_dotenv()

# https://developers.google.com/maps/documentation/places/web-service/supported_types
ALLOWED_BUSINESS_TYPES = [
    "lawyer",
    "accounting",
    "real_estate_agency",
    "insurance_agency",
    "dentist",
    "doctor",
    "plumber",
    "electrician",
    "roofing_contractor",
    "restaurant",
]

_gmaps = None

# created on first use so importing this file never needs the API key
def _client() -> googlemaps.Client:
    global _gmaps
    if _gmaps is None:
        _gmaps = googlemaps.Client(key=os.getenv("GOOGLE_API_KEY"))
    return _gmaps

# optional progress callback: emit("message") -> the dashboard shows it, the terminal prints it
def _log(emit: Callable[[str], None] | None, message: str) -> None:
    if emit:
        emit(message)
    else:
        print(message)

def discover(
    zipcode: str,
    business_type: str,
    radius: int = 10000,
    emit: Callable[[str], None] | None = None,
) -> list[dict]:
    if business_type not in ALLOWED_BUSINESS_TYPES:
        raise ValueError(
            f"'{business_type}' is not a supported business type. "
            f"Choose one of these: {ALLOWED_BUSINESS_TYPES}"
        )
    gmaps = _client()

    # using geocode to translate zip code to lat and lng
    geocode_result = gmaps.geocode(zipcode)
    if not geocode_result:
        raise ValueError(f"Google could not find a location for zip code '{zipcode}'")
    lat_lng = geocode_result[0]["geometry"]["location"]
    # Returns: {'lat': some number, 'lng': some number}
    _log(emit, f"Zip {zipcode} -> lat {lat_lng['lat']:.4f}, lng {lat_lng['lng']:.4f}")

    results = gmaps.places_nearby(
        location=lat_lng,
        radius=radius,
        type=business_type
    )

    businesses = []
    page = 1
    # Only keep operational businesses
    while True:
        for place in results.get("results", []):
            status = place.get("business_status", "OPERATIONAL")
            # skip closed businesses
            if status != "OPERATIONAL":
                continue
            businesses.append({
                "name": place.get("name"),
                "place_id": place.get("place_id"),
                "rating": place.get("rating", 0),
                "review_count": place.get("user_ratings_total", 0),
                "types": place.get("types", []),
            })
        _log(emit, f"Page {page}: {len(businesses)} operational businesses so far")
        # Check if a next page exists
        next_page_token = results.get("next_page_token")

        if not next_page_token:
            break  # No more results

        time.sleep(2)

        # Fetch the next 20 results using the token
        results = gmaps.places_nearby(page_token=next_page_token)
        page += 1

    _log(emit, f"{len(businesses)} businesses found")
    return businesses

# weighted scoring model using logarithmic review scaling
def score_business(biz: dict) -> float:
    rating = biz.get('rating', 0) or 0
    reviews = biz.get('review_count', 0) or 0

    review_weight = math.log10(reviews + 1)

    if rating >= 3.5:
        return rating * (1 + review_weight)
    else:
        return rating / (1 + review_weight)

# dynamically rank and extract the top N% highest-quality business leads (default 25%).
# returns list of dictionary of top businesses
def filter_top_25(businesses: list[dict], top_percent: float = 25) -> list[dict]:
    sorted_businesses = sorted(businesses, key=score_business, reverse=True)

    cutoff_count = math.ceil(len(sorted_businesses) * top_percent / 100)
    print(f'finished filtering for top {top_percent:g}%')
    return sorted_businesses[:cutoff_count]
