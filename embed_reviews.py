import os
from dotenv import load_dotenv
from openai import OpenAI
from pinecone import Pinecone
import json

load_dotenv()

EMBEDDING_MODEL = "text-embedding-3-small"
EMBEDDING_DIMENSIONS = 1536
# OpenAI list price for text-embedding-3-small, used only for the dashboard's cost estimate
EMBEDDING_USD_PER_MILLION_TOKENS = 0.02
INDEX_NAME = "reviews"
# OpenAI accepts at most 2048 inputs per embeddings request
EMBED_BATCH_SIZE = 1000
# Pinecone accepts at most 1000 IDs per delete call
PINECONE_BATCH_SIZE = 500

# clients are created on first use so importing this file needs no network or keys
_openai_client = None
_index = None

def openai_client() -> OpenAI:
    global _openai_client
    if _openai_client is None:
        _openai_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))
    return _openai_client

def get_index():
    global _index
    if _index is None:
        pc = Pinecone(api_key=os.getenv("PINECONE_API_KEY"))
        _index = pc.Index(INDEX_NAME)
    return _index

def load_json(file_path: str) -> list[dict]:
    with open(file_path, "r", encoding="utf-8") as file:
        return json.load(file)

def embed_texts_with_usage(texts: list[str]) -> tuple[list[list[float]], int]:
    """Embeds texts in batches. Returns (embeddings in the same order, total tokens used)."""
    embeddings: list[list[float]] = []
    tokens = 0
    for start in range(0, len(texts), EMBED_BATCH_SIZE):
        objects = openai_client().embeddings.create(
            model=EMBEDDING_MODEL,
            input=texts[start:start + EMBED_BATCH_SIZE]
        )
        # for item in objects.data, -> item.embedding
        embeddings.extend(item.embedding for item in objects.data)
        tokens += objects.usage.total_tokens
    return embeddings, tokens

def embed_texts(texts: list[str]) -> list[list[float]]:
    return embed_texts_with_usage(texts)[0]

def upsert_index(reviews: list[dict], embeddings: list[list[float]], zipcode: str, business_type: str):
    vectors_to_upsert = []
    for i, (review, vector) in enumerate(zip(reviews, embeddings)):
        vectors_to_upsert.append({
            'id': f"{review['place_id']}_{i}",
            'values': vector,
            'metadata': {
                'place_id': review['place_id'],
                "zipcode": zipcode,
                "business_type": business_type,
                'text': review['text']
            }
        })
    upsert_vectors(vectors_to_upsert)

# --- helpers used by the dashboard API ---

def upsert_vectors(vectors: list[dict]) -> int:
    for start in range(0, len(vectors), PINECONE_BATCH_SIZE):
        get_index().upsert(vectors=vectors[start:start + PINECONE_BATCH_SIZE], show_progress=False)
    return len(vectors)

def delete_vectors(ids: list[str]) -> int:
    for start in range(0, len(ids), PINECONE_BATCH_SIZE):
        get_index().delete(ids=ids[start:start + PINECONE_BATCH_SIZE])
    return len(ids)

def list_vector_ids() -> list[str]:
    ids: list[str] = []
    for page in get_index().list():
        ids.extend(item.id for item in page.vectors)
    return ids

def index_stats() -> dict:
    stats = get_index().describe_index_stats()
    return {"total_vectors": stats.total_vector_count, "dimension": stats.dimension}

def query_similar(vector: list[float], top_k: int = 10, filter: dict | None = None) -> list[dict]:
    response = get_index().query(vector=vector, top_k=top_k, filter=filter, include_metadata=True)
    return [
        {"id": match.id, "score": match.score, "metadata": dict(match.metadata or {})}
        for match in response.matches
    ]

if __name__ == "__main__":
    path = "cleaned_data/75080_lawyer.json"

    reviews = load_json(path)
    texts = [review['text'] for review in reviews]
    embedded = embed_texts(texts)
    upsert_index(reviews, embedded, '75080', 'lawyer')
