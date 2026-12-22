import os
from dotenv import load_dotenv
from pinecone import Pinecone
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import silhouette_score

load_dotenv()

def fetch_reviews(zipcode: str, business_type: str) -> list[dict]:
    # NOTE: querying with an all-zero vector is fragile (cosine similarity is undefined for it).
    # The dashboard clusters from embeddings saved in Postgres instead.
    index = Pinecone(api_key=os.getenv("PINECONE_API_KEY")).Index("reviews")
    dummy_vector = [0.0] * 1536
    response = index.query(
        vector=dummy_vector,
        filter={
            "zipcode": zipcode,
            "business_type": business_type
        },
        top_k=1000,
        include_values=True,
        include_metadata=True
    )
    reviews = []
    for match in response.matches:
        reviews.append({
            'embedding': match.values,
            "text": match.metadata["text"]
        })
    return reviews

def score_k_range(embeddings: list[list[float]], k_min: int = 2, k_max: int = 6) -> list[dict]:
    '''
        kmeans.fit_predict(embeddings) takes the list of review embeddings,
        runs K-means using the configuration we set (n_clusters, etc.),
        and returns a label for each embedding.
        The returned labels array has the same number of items as there are reviews.
        Each index corresponds to the review/embedding at
        that same index, and the value tells us which cluster that review belongs to.

        Silhouette score (-1 to 1) measures how well separated the clusters are.
        It needs 2 <= k <= number_of_reviews - 1, so the range is trimmed for small runs.
    '''
    k_max = min(k_max, len(embeddings) - 1)
    scores = []
    for k in range(k_min, k_max + 1):
        kmeans = KMeans(n_clusters=k, random_state=42, n_init=10)  # configure K-means with k clusters
        labels = kmeans.fit_predict(embeddings)  # labels
        scores.append({"k": k, "silhouette": float(silhouette_score(embeddings, labels))})
    return scores

def cluster_labels(embeddings: list[list[float]], k: int) -> list[int]:
    kmeans = KMeans(n_clusters=k, random_state=42, n_init=10)
    return [int(label) for label in kmeans.fit_predict(embeddings)]

def project_2d(embeddings: list[list[float]]) -> list[tuple[float, float]]:
    # squash 1536 dimensions down to 2 so the reviews can be drawn as a scatter plot
    points = PCA(n_components=2, random_state=42).fit_transform(embeddings)
    return [(float(x), float(y)) for x, y in points]

def cluster_reviews(reviews: list[dict]) -> list[dict]:
    embeddings = [review["embedding"] for review in reviews]
    scores = score_k_range(embeddings)
    for score in scores:
        print(score["k"])
        print(score["silhouette"])
    return scores

if __name__ == "__main__":
    fetched_reviews = fetch_reviews('75080', 'lawyer')
    cluster_reviews(fetched_reviews)
