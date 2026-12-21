"""Export only public road geometry and routing attributes from an OSM map extract."""

import json
import sys
from pathlib import Path
from xml.etree import ElementTree

ROAD_TYPES = {
    "primary": 40,
    "secondary": 35,
    "tertiary": 30,
    "unclassified": 25,
    "residential": 25,
    "living_street": 15,
    "service": 15,
    "primary_link": 30,
    "secondary_link": 25,
    "tertiary_link": 25,
}


def export(source, target):
    root = ElementTree.parse(source).getroot()
    nodes = {
        node.attrib["id"]: [float(node.get("lon")), float(node.get("lat"))]
        for node in root.iter("node")
    }
    features = []
    for way in root.iter("way"):
        tags = {tag.get("k"): tag.get("v") for tag in way.iter("tag")}
        highway = tags.get("highway")
        access = tags.get("motor_vehicle", tags.get("vehicle", tags.get("access")))
        if (
            highway not in ROAD_TYPES
            or access in {"no", "private"}
            or tags.get("service") == "driveway"
        ):
            continue
        points = [nodes[node.attrib["ref"]] for node in way.iter("nd")]
        if len(points) < 2:
            continue
        direction = tags.get(
            "oneway", "yes" if tags.get("junction") == "roundabout" else "no"
        )
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": points},
                "properties": {"speed": ROAD_TYPES[highway], "direction": direction},
            }
        )
    collection = {
        "type": "FeatureCollection",
        "attribution": "© OpenStreetMap contributors",
        "features": features,
    }
    Path(target).write_text(
        json.dumps(collection, separators=(",", ":"), ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    export(sys.argv[1], sys.argv[2])
