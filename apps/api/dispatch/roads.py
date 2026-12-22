import heapq
import json
from functools import lru_cache
from itertools import pairwise
from math import hypot
from pathlib import Path

from dispatch.demo import DEPOT

EXTRACT = Path(__file__).resolve().parents[3] / "fixtures" / "curitiba-roads.geojson"


def kilometers(a, b):
    return hypot((a[0] - b[0]) * 100.4, (a[1] - b[1]) * 111.2)


@lru_cache(maxsize=1)
def graph():
    network = {}
    for feature in json.loads(EXTRACT.read_text(encoding="utf-8"))["features"]:
        props = feature["properties"]
        coordinates = list(map(tuple, feature["geometry"]["coordinates"]))
        for start, end in pairwise(coordinates):
            km = kilometers(start, end)
            minutes = km * 60 / props["speed"]
            starts = network.setdefault(start, [])
            ends = network.setdefault(end, [])
            if props["direction"] != "-1":
                starts.append((end, minutes, km))
            if props["direction"] not in {"yes", "1", "true"}:
                ends.append((start, minutes, km))
    return network


def shortest_paths(network, start):
    costs = {start: (0.0, 0.0)}
    queue = [(0.0, 0.0, start)]
    while queue:
        minutes, km, node = heapq.heappop(queue)
        if (minutes, km) != costs[node]:
            continue
        for neighbor, step_minutes, step_km in network[node]:
            candidate = (minutes + step_minutes, km + step_km)
            if neighbor not in costs or candidate < costs[neighbor]:
                costs[neighbor] = candidate
                heapq.heappush(queue, (*candidate, neighbor))
    return costs


@lru_cache(maxsize=1)
def routing_nodes():
    network = graph()
    forward = {
        node: [neighbor for neighbor, _, _ in edges] for node, edges in network.items()
    }
    reverse = {node: [] for node in network}
    for node, neighbors in forward.items():
        for neighbor in neighbors:
            reverse[neighbor].append(node)
    depot = min(network, key=lambda node: kilometers(DEPOT, node))

    def reachable(adjacency):
        seen, queue = {depot}, [depot]
        for node in queue:
            for neighbor in adjacency[node]:
                if neighbor not in seen:
                    seen.add(neighbor)
                    queue.append(neighbor)
        return seen

    return sorted(reachable(forward) & reachable(reverse))


def road_matrix(points):
    network = graph()
    snapped = [
        min(routing_nodes(), key=lambda node: kilometers(point, node))
        for point in points
    ]
    if any(
        kilometers(point, node) > 0.25
        for point, node in zip(points, snapped, strict=True)
    ):
        raise ValueError("Point outside demo road coverage")
    costs = {node: shortest_paths(network, node) for node in set(snapped)}
    return [[costs[start][end] for end in snapped] for start in snapped]
