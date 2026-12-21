// swift-tools-version: 5.9
// piko-qwen: Qwen3-TTS for the Electron app on Apple-Silicon Macs, through the same mlx-audio-swift the Swift app uses.
// Build with scripts/build-qwen-helper.sh (xcodebuild, because MLX's Metal shaders don't build with plain `swift build`).
import PackageDescription

let package = Package(
    name: "piko-qwen",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/Blaizzy/mlx-audio-swift", revision: "8d86630ade569728aaea3dc1a29fc44e2efa719b"),
    ],
    targets: [
        .executableTarget(
            name: "piko-qwen",
            dependencies: [
                .product(name: "MLXAudioTTS", package: "mlx-audio-swift"),
                .product(name: "MLXAudioCore", package: "mlx-audio-swift"),
            ]
        ),
    ]
)
