import Foundation
import Vision

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let expected = [
    "Rastreio: LMD-DEMO-104", "Destinatário: Pessoa Demo", "CEP: 80000-000",
    "Logradouro: Rua Exemplo", "Número: 12", "Cidade: Curitiba"
]
for _ in 0..<7 {
    let recognize = VNRecognizeTextRequest()
    recognize.recognitionLevel = .accurate
    recognize.recognitionLanguages = ["pt-BR", "en-US"]
    let start = DispatchTime.now()
    try VNImageRequestHandler(url: url).perform([recognize])
    let milliseconds = Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
    let text = recognize.results?.compactMap { $0.topCandidates(1).first?.string } ?? []
    let barcode = VNDetectBarcodesRequest()
    barcode.symbologies = [.code39]
    try VNImageRequestHandler(url: url).perform([barcode])
    let values = barcode.results?.compactMap(\.payloadStringValue) ?? []
    let correct = expected.filter { text.contains($0) }
    print(String(format: "%.1f ms", milliseconds), "corretos:", correct.count, "/", expected.count,
          "barcode:", values.joined(separator: ","), "ausentes:", expected.filter { !correct.contains($0) })
}
