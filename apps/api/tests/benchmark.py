import random
from statistics import median
from time import perf_counter

from dispatch.optimizer import optimize

rng = random.Random(12)
print("paradas,mediana_ms,max_ms,amostras")
for count in (10, 30, 60):
    stops = [
        {
            "id": str(index),
            "point": [-49.280 + rng.random() * 0.012, -25.433 + rng.random() * 0.010],
            "service": 5,
            "fixed": index % 14 == 0,
            "window": [480, 720] if index % 7 == 0 else None,
            "parcels": [{"status": "pending"}],
        }
        for index in range(count)
    ]
    samples = []
    for _ in range(7):
        start = perf_counter()
        optimize(stops)
        samples.append((perf_counter() - start) * 1000)
    print(f"{count},{median(samples):.2f},{max(samples):.2f},{len(samples)}")
