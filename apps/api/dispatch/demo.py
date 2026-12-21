from datetime import date

DEPOT = [-49.274, -25.431]
CANDIDATES = [
    {
        "id": "centro",
        "label": "Rua Exemplo, Centro — Curitiba (fictício)",
        "point": [-49.268, -25.433],
    },
    {
        "id": "norte",
        "label": "Rua Exemplo, Norte — Curitiba (fictício)",
        "point": [-49.270, -25.423],
    },
]


def new_route(demo):
    stops = []
    if demo:
        for key, point, fixed, window, ids in [
            ("norte", [-49.270, -25.423], False, [485, 550], ["101", "102"]),
            ("central", [-49.268, -25.433], True, None, ["103"]),
            ("oeste", [-49.280, -25.428], False, None, ["105"]),
        ]:
            stops.append(
                {
                    "id": key,
                    "point": point,
                    "fixed": fixed,
                    "window": window,
                    "service": 5,
                    "address": f"Parada fictícia {key} — Curitiba",
                    "parcels": [
                        {
                            "id": f"demo-{number}",
                            "tracking": f"LMD-DEMO-{number}",
                            "recipient": "Pessoa Demo",
                            "street": f"Rua fictícia {key}",
                            "number": "12",
                            "city": "Curitiba",
                            "district": "",
                            "postalCode": "",
                            "extra": "",
                            "status": "pending",
                            "photoRequired": number == "101",
                            "loaded": False,
                            "proof": False,
                        }
                        for number in ids
                    ],
                }
            )
    return {
        "date": date.today().isoformat(),
        "planningRevision": 0,
        "stops": stops,
        "drafts": [],
        "conflicts": [],
    }
