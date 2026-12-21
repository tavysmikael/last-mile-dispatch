# Last Mile Dispatch

MVP de última milha para motoristas autônomos e pequenas operações. Interface em pt-BR, com marca própria e operação demonstrativa independente. Não se conecta a plataformas comerciais nem importa dados operacionais sem ação do usuário.

![Painel Web com uma entrega sincronizada, usando dados fictícios](docs/painel.png)

## Executar no macOS

**Pré-requisitos:** Node 24, npm, Python 3.13 e Docker com Compose para PostgreSQL. Android: JDK 21, Android SDK 37, build-tools 37.0.0, NDK 27.1.12297006 e um emulador ou dispositivo. iOS: Xcode compatível com Expo SDK 58, CocoaPods e um simulador ou dispositivo. O SDK 58 foi escolhido junto com React Native 0.88.2 e React 19.3.0, conforme o template oficial. O OCR usa Apple Vision no iOS e ML Kit no Android via `expo-text-extractor`; Expo Go não inclui esse módulo.

Da raiz:

```sh
npm ci
python3.13 -m venv .venv
.venv/bin/python -m pip install -r apps/api/requirements.txt
docker compose up -d --wait db
cp -n .env.example .env
set -a; source .env; set +a
cd apps/api
../../.venv/bin/python -m alembic upgrade head
../../.venv/bin/python -m uvicorn dispatch.main:app --host 0.0.0.0 --port 8000 --no-access-log
```

A API abre em [localhost:8000/docs](http://localhost:8000/docs) e expõe [OpenAPI](http://localhost:8000/openapi.json). Sem Docker, antes de migrar e iniciar, substitua a URL por `DATABASE_URL=sqlite:///dispatch.db`; PostgreSQL é a referência para concorrência e CI. A porta local do PostgreSQL é 55432 por padrão. Para alterá-la, ajuste em conjunto `DISPATCH_DB_PORT` e `DATABASE_URL`.

Em outros terminais, da raiz:

```sh
# Painel: http://localhost:5173
VITE_DEMO=1 npm run dev -w @dispatch/web

# Android: emulador padrão, ou use o IP do Mac para um telefone na mesma rede.
EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_API_URL=http://10.0.2.2:8000 npm run android -w @dispatch/mobile

# iOS: simulador.
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer EXPO_PUBLIC_DEMO=1 npm run ios -w @dispatch/mobile
```

Após instalar o development build, o Metro pode ser iniciado com `EXPO_PUBLIC_DEMO=1 npm run start -w @dispatch/mobile`. Use uma configuração com JS embarcado para testar um **relançamento completamente offline**:

```sh
cd apps/mobile
EXPO_PUBLIC_DEMO=1 npx expo run:android --variant release
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer EXPO_PUBLIC_DEMO=1 npx expo run:ios --configuration Release
```

Em Xcode 27.3, o build local de simulador precisou de `ARCHS=arm64 ONLY_ACTIVE_ARCH=YES` após uma falha do compilador x86_64. Em iPhone físico, configure assinatura e um endpoint acessível por HTTPS. Use `VITE_API_URL` e `EXPO_PUBLIC_API_URL` para apontar para outra API, e `WEB_ORIGINS` para as origens Web autorizadas. Nenhum serviço pago é necessário para a demonstração.

## Roteiro de três minutos

1. **0:00–0:45 — Foto e revisão.** Abra **Etiqueta** com o veículo parado, fotografe a [etiqueta fictícia](fixtures/etiqueta.html) ou importe o PNG do conjunto demo. A amostra de texto no app é uma alternativa para testar revisão sem câmera. O código vem do OCR ou da leitura de Code 39. Revise os campos e busque Rua Exemplo em Curitiba.
2. **0:45–1:20 — Endereço e rota.** Escolha um dos dois endereços demonstrativos. Não é possível enviar o rascunho ao otimizador até confirmar. Em **Carga**, confira o rastreio. Em **Minha rota**, compare ordem, tempo e distância; aplique a sugestão. A parada central é fixa e a norte tem uma janela e dois pacotes.
3. **1:20–2:20 — Baixa offline.** Baixe a rota, desligue a rede e abra LMD-DEMO-101. Fotografe o comprovante e guarde o registro. Encerre e reabra a versão embarcada: a fila e a rota salva permanecem. No simulador, importe uma foto fictícia pelo botão demo no lugar da câmera.
4. **2:20–3:00 — Retorno da rede.** Reconecte. A fila envia o evento e o comprovante; o painel atualiza em até um ciclo de polling (4 s em condições normais). Abra **Ver foto**. Para testar isolamento, entre com `demo-outra-conta`; a conta não vê a rota nem as fotos da primeira.

## Arquitetura e decisões para entrevista

- **Revisão do OCR.** Reconhecimento on-device de texto latino, seguido de parser conservador para campos rotulados. Nunca preenche com texto do remetente, e não trata texto lido como endereço confirmado. O rastreio manual ou escaneado é normalizado no servidor e único dentro da operação. O MVP não estima confiança por campo; a interface destaca ausência e pede revisão de todos os preenchidos.
- **Objetivo da sequência.** Gera uma matriz assimétrica e compara as duas ordens na mesma matriz. A heurística faz trocas nos índices móveis e prioriza reduzir violações de janela, depois minutos em deslocamento e, como desempate, tempo total com espera e serviço. Paradas fixadas e atendidas são preservadas. Não promete ótimo global. Pode mostrar economia negativa quando for necessário percorrer mais para atender janelas.
- **Matriz local ou Valhalla.** O recorte OSM incluído usa Dijkstra, sentidos e velocidades estáticas por tipo de via; não prevê trânsito nem modela conversões ou todo o acesso viário. A origem e o destino são configuráveis no painel. A matriz usa retorno à origem quando o destino é omitido. Para uma instância Valhalla provisionada à parte, defina `VALHALLA_URL`; a API consulta `/sources_to_targets`. O painel usa MapLibre e o recorte local sem consumir tiles públicos; `VITE_MAP_STYLE_URL` pode apontar para estilo/tiles autorizados com atribuição.
- **Idempotência.** Antes de confirmar a ação na tela, SQLite registra o UUID do evento e a referência à foto copiada para armazenamento persistente. API grava recibo, status e foto na mesma transação PostgreSQL. Repetir o UUID com o payload original retorna o mesmo recibo; mudar o payload é rejeitado. O app só libera a foto após o recibo. Se o plano foi alterado, preserva o evento, registra conflito e não rebaixa uma entrega já concluída.
- **Isolamento antes de papéis.** A operação possui uma rota ativa por conta. FastAPI HTTPBearer valida chaves distintas e todas as consultas de rota e comprovante são escopadas por conta. Não há provisionamento self-service, papéis ou identidade multiusuário neste MVP.

| Área | Caminho |
| --- | --- |
| App Expo, captura e outbox | [apps/mobile](apps/mobile/) |
| React/Vite, importação e acompanhamento | [apps/web](apps/web/) |
| API FastAPI, PostgreSQL e migrações Alembic | [apps/api](apps/api/) |
| Tipos e parser compartilhados | [packages/contracts](packages/contracts/) |
| Amostras e recorte viário | [fixtures](fixtures/) |

## Testes

```sh
npm run lint
npm run typecheck
npm test
npm run build
(cd apps/api && ../../.venv/bin/ruff check . && ../../.venv/bin/ruff format --check .)
(cd apps/api && DISPATCH_DEMO=1 DATABASE_URL=sqlite:///tests.db ../../.venv/bin/python -m pytest -q)
npm exec -w @dispatch/web -- playwright install chromium
# Use portas 8011/5179 livres e um banco descartável novo por execução.
DISPATCH_PYTHON="$PWD/.venv/bin/python" E2E_DATABASE_URL=sqlite:///e2e-$(date +%s).db npm run e2e -w @dispatch/web
```

Os testes de API **apagam os registros do banco indicado em `DATABASE_URL`**. Nunca aponte esses testes para um banco operacional. A [CI](.github/workflows/ci.yml) usa PostgreSQL descartável, valida upgrade/downgrade, roda lint, tipos, testes, build e Playwright. O job Android exporta `last-mile-dispatch-dev-apk` (development build/Metro) e `last-mile-dispatch-offline-demo-apk` (JS embarcado, assinatura de teste) e tenta a inicialização do APK embarcado em emulador. Veja o [registro de validação](docs/validacao.md) para os resultados e limites.

## Dados, configuração e limites

- Modo demo usa chaves públicas conhecidas. Não exponha esse modo fora da rede de testes. Fora dele, chaves de alta entropia ficam no ambiente do servidor, digite-as no app/painel e use HTTPS. Não coloque chaves reais em variáveis `EXPO_PUBLIC_*` ou `VITE_*`, que são incorporadas aos clientes.
- Provas só podem ser acessadas com autorização; não há URLs públicas. A API rejeita imagens inválidas/grandes, recodifica JPEG sem EXIF e desabilita cache do navegador. Desative logs de acesso no servidor/proxy para evitar registrar identificadores ou parâmetros de geocodificação. SQLite e fotos locais dependem das proteções do sistema operacional.
- O MVP retém comprovantes no banco até exclusão administrativa; não há expurgo automático. Para pilotos, defina prazo, responsável, política de backups, expurgo e testes de restauração antes de aceitar dados pessoais. Para descartar uma demonstração, use um banco/volume exclusivo e limpe os dados do app no dispositivo de teste. A confirmação offline guarda somente a rota, rascunhos e eventos: **não** inclui mapa offline ou recálculo offline.
- A geocodificação sem serviços adicionais é propositalmente fictícia. Configure NOMINATIM_URL para uma instância própria de Nominatim que possa receber os endereços autorizados, ou confirme manualmente com coordenadas no app ou pino no painel. O upload é refeito por inteiro após uma interrupção. Não há mapas de navegação próprios, trânsito ao vivo, agenda multirrota, OCR de layout arbitrário, pagamentos ou integrações comerciais.
- Código sob [MIT](LICENSE). Geometria viária sob ODbL 1.0 com atribuição a [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Dependências mantêm suas licenças originais.
