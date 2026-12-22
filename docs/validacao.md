# Validação de engenharia

## O que cada teste prova

| Cenário | Evidência automatizada |
| --- | --- |
| OCR e conferência | Parser TypeScript verifica separação de remetente, preservação do código lido e campos vazios. A etiqueta específica tem texto e Code 39. |
| Endereço ambíguo | Integração API e Playwright verificam rascunho fora da rota, seleção explícita e inclusão. |
| Duplicatas e agrupamento | Integração API cobre duplicata, dois pacotes por parada e conferência por rastreio. |
| Restrições | Integração API valida janela inviável, parada fixada, ordem preservada de paradas concluídas e conjunto completo. |
| Comprovante e reenvio | Integração API e Playwright simulam perda da resposta e repetem o mesmo UUID; o painel vê a entrega e abre o comprovante. |
| Privacidade | Integração API testa 401, isolamento entre contas (inclusive comprovante), remoção de metadados e resposta sem cache. |

O Playwright usa aplicação e API reais, mas gera o envio do motorista pelo cliente HTTP do teste. Ele não substitui o teste da fila de um dispositivo.

## Evidência nativa local

- **iOS:** build Release arm64 com JS embarcado, iPhone 18 Pro simulado com iOS 27.3. A [etiqueta importada](ios-etiqueta.png) passou pelo OCR no app; o campo Número foi corrigido de 12 para 14 antes de confirmar o endereço ambíguo. O servidor recebeu o número corrigido e o motorista aplicou a [ordem sugerida](ios-rota.png).
- Com a API local interrompida, o app recebeu um JPEG de demonstração, registrou a baixa e foi encerrado e relançado. Na [rota relançada](ios-offline.png), a fila ainda tinha um evento; foram verificados em disco o registro SQLite e um JPEG de 56.105 bytes. Após o retorno da API, foi preciso corrigir o multipart: o Expo SDK 58 rejeita a representação antiga de anexo por `{ uri }`. O build corrigido usou `File` como Blob, recuperou a baixa já guardada e o [painel](painel.png) exibiu e abriu a foto. O banco registrou um único evento (JPEG sanitizado de 46.706 bytes). Foi uma falha de transporte até a API no simulador, não um ensaio de rádio celular ou de câmera física.
- **Android:** JDK 21, Gradle 9.4.1, NDK 27.1.12297006, SDK de compilação 37 e alvo 36. Builds arm64 localmente aprovados para debug e Release com JS embarcado. O AVD local permaneceu offline após erro de permissão `mprotect` do QEMU em ambos os modos de GPU. A CI também inclui um teste de inicialização em emulador Linux. Câmera e ML Kit em aparelho físico não foram medidos.

## Teste móvel manual

1. Iniciar API com `DISPATCH_DEMO=1` e banco novo. Iniciar o app com JS embarcado; um build de desenvolvimento pode depender do Metro para abrir quando totalmente desconectado.
2. Importar [etiqueta-lmd-demo-104.png](../fixtures/etiqueta-lmd-demo-104.png) ou fotografar a versão impressa num dispositivo físico. Revisar seis campos reconhecidos. Não preencher a partir do remetente.
3. Buscar Rua Exemplo em Curitiba. Confirmar apenas após selecionar Centro ou Norte. Confirmar o pacote e conferir o rastreio na aba Carga.
4. Otimizar, verificar tempo/distância e aplicar a sugestão. Desconectar após baixar a rota, registrar LMD-DEMO-101 com foto, fechar completamente o app e abrir de novo. A foto deve continuar retida e o registro deve estar na fila.
5. Restabelecer conexão; confirmar um único recibo e o novo status no painel. Para perda de resposta após o commit, repetir a mesma requisição no teste Web/API. O upload é reenviado inteiro; não há protocolo de retomada por partes.
6. Repetir em Android físico e simulador/emulador; registrar plataforma separadamente. O simulador iOS não substitui a câmera física.

## Medições

A etiqueta identificada, o benchmark de visão e o script de roteirização estão no repositório. O benchmark de visão é Mac/Vision isolado e não mede câmera, edição, renderização do React Native ou ML Kit. A instrumentação da interface demo mede apenas da devolução da imagem pelo seletor à extração/análise e atualização preliminar do estado.

**Apple M5, macOS 27.2.1, Xcode 27.3, Python 3.13.18.** Tempos de parede, sem API externa e sem medir renderização Web. Sete repetições por escala, semente 12, recorte incluído, matriz e busca de sequência combinadas:

| Paradas | Mediana | Máximo |
| --- | ---: | ---: |
| 10 | 6,86 ms | 10,70 ms |
| 30 | 34,62 ms | 41,92 ms |
| 60 | 168,48 ms | 261,44 ms |

Na medição inicial, um nó de borda não alcançava as demais paradas na amostra de 60. O encaixe passou a escolher nós no componente acessível de ida e volta da origem demonstrativa. A escolha do componente e os limites do recorte devem ser considerados ao interpretar a medição; não é um benchmark de Valhalla.

**Vision no Mac:** PNG de 660 × 600 px, 7 leituras repetidas da mesma imagem LMD-DEMO-104. Texto correto em cada leitura para rastreio, destinatário, CEP, logradouro, número e cidade (7/7 por campo); Code 39 correto em 7/7. Mediana de 51,6 ms para reconhecimento de texto, máximo de 266,8 ms. Não generaliza para fotos, iluminação diferente, campos opcionais ausentes nem outros leiautes.

**OCR dentro do app iOS:** 1.363 ms em uma importação e recorte da mesma etiqueta no simulador, do retorno do seletor à atualização dos campos em JavaScript. Não é uma medida do disparo de uma câmera física.

```sh
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun swift fixtures/vision-benchmark.swift fixtures/etiqueta-lmd-demo-104.png
cd apps/api
PYTHONPATH=. python tests/benchmark.py
```
