import json
import emoji
import re
from pathlib import Path

# cleans one review's text (used by clean_reviews below and by the dashboard's Clean stage)
def clean_text(text: str) -> str:
    text = emoji.replace_emoji(text, replace="")

    text = re.sub(r"[‘’]", "'", text)
    text = re.sub(r"[“”]", '"', text)

    # punctuation fix
    text = re.sub(r"([!?])\1+", r"\1", text)
    text = re.sub(r"[!?]{2,}", lambda m: m.group(0)[-1], text)

    text = re.sub(r"\s+", " ", text)
    return text.strip()

def clean_reviews(reviews: list[dict], output_dir: str, batch_name: str, zipcode: str, business_type: str) -> str:

    output_path = Path(output_dir) / f"{batch_name}.json"

    cleaned_reviews = []
    for review in reviews:
        cleaned_reviews.append({
            "place_id": review["place_id"],
            "zipcode": zipcode,
            "business_type": business_type,
            "text": clean_text(review["text"])
        })

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as file:
        json.dump(cleaned_reviews, file, indent=2, ensure_ascii=False)

    return str(output_path)

if __name__ == "__main__":
    # re-clean an existing batch file in place
    path = "cleaned_data/75080_lawyer.json"
    with open(path, encoding="utf-8") as file:
        reviews = json.load(file)
    output_file = clean_reviews(reviews, "cleaned_data", "75080_lawyer", "75080", "lawyer")
    print(f"Cleaned reviews saved to {output_file}")
