import math
import os

import httpx

from dispatch.demo import DEPOT
from dispatch.roads import road_matrix


def matrix(points):
    url = os.getenv("VALHALLA_URL")
    if url:
        locations = [{"lon": lon, "lat": lat} for lon, lat in points]
        response = httpx.post(
            url.rstrip("/") + "/sources_to_targets",
            json={
                "sources": locations,
                "targets": locations,
                "costing": "auto",
                "units": "kilometers",
            },
            timeout=12,
        )
        response.raise_for_status()
        return [
            [(cell["time"] / 60, cell["distance"]) for cell in row]
            for row in response.json()["sources_to_targets"]
        ], "Valhalla · malha configurada, sem trânsito em tempo real"

    return road_matrix(
        points
    ), "OpenStreetMap · recorte de Curitiba, velocidades estáticas"


def optimize(stops, origin=None, destination=None, departure=480):
    if origin is None:
        origin = DEPOT
    travel, source = matrix(
        [origin] + [stop["point"] for stop in stops] + [destination or origin]
    )
    order = list(range(len(stops)))
    completed = {
        i
        for i, stop in enumerate(stops)
        if all(p["status"] != "pending" for p in stop["parcels"])
    }
    movable = [i for i in order if not stops[i]["fixed"] and i not in completed]

    def evaluate(sequence):
        time, km, previous = float(departure), 0.0, 0
        violations = []
        drive = 0.0
        for index in sequence:
            if index in completed:
                continue
            minutes, distance = travel[previous][index + 1]
            time += minutes
            drive += minutes
            km += distance
            stop = stops[index]
            if stop["window"]:
                start, end = stop["window"]
                time = max(time, start)
                if time > end:
                    violations.append(stop["id"])
            time += stop["service"]
            previous = index + 1
        if previous:
            minutes, distance = travel[previous][-1]
            drive += minutes
            time += minutes
            km += distance
        return {
            "minutes": round(drive, 2),
            "kilometers": round(km, 2),
            "violations": violations,
            "elapsed": round(time - departure, 2),
        }

    def score(estimate):
        return len(estimate["violations"]), estimate["minutes"], estimate["elapsed"]

    original = best = evaluate(order)
    for _ in range(min(12, len(movable))):
        candidate_order = order
        for left, first in enumerate(movable):
            for second in movable[left + 1 :]:
                trial = order.copy()
                trial[first], trial[second] = trial[second], trial[first]
                estimate = evaluate(trial)
                if score(estimate) < score(best):
                    candidate_order, best = trial, estimate
        if candidate_order is order:
            break
        order = candidate_order
    assert math.isfinite(best["minutes"])
    return {
        "order": [stops[i]["id"] for i in order],
        "original": original,
        "suggested": best,
        "source": source,
    }
