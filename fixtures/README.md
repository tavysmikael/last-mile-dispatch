# Dados de demonstração

- [etiqueta.html](etiqueta.html): LMD-DEMO-104, etiqueta fictícia para imprimir ou fotografar. Tem o mesmo rastreio no texto e no Code 39. Contém seis campos verificáveis, um bloco de remetente que deve ser ignorado e dois campos opcionais ausentes.
- [importacao.csv](importacao.csv): duas linhas válidas, uma sem rastreio e outra duplicada.
- [curitiba-roads.geojson](curitiba-roads.geojson): geometria das vias públicas, sentido e velocidades **estimadas por categoria**, sem dados de destinatários. Fonte: [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Recorte de 21/12/2026 UTC, bbox `-49.282,-25.436,-49.265,-25.422`, Curitiba, PR.
- Todas as etiquetas, pacotes e endereços operacionais são fictícios. As coordenadas demonstrativas correspondem à região pública do mapa, não a endereços de clientes.

Para regenerar o recorte (o resultado muda conforme o OSM é editado):

```sh
curl -fL 'https://api.openstreetmap.org/api/0.6/map?bbox=-49.282,-25.436,-49.265,-25.422' -o /tmp/dispatch-curitiba.osm
python fixtures/extract-roads.py /tmp/dispatch-curitiba.osm fixtures/curitiba-roads.geojson
```

O conversor descarta nomes, identificadores e metadados de edição do XML. O arquivo resultante, não o XML bruto, é mantido neste repositório.
