// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GolfSeekCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "GolfSeekCore", targets: ["GolfSeekCore"]),
    ],
    targets: [
        .target(name: "GolfSeekCore", resources: [.process("Resources")]),
        .executableTarget(name: "golfseek-bench", dependencies: ["GolfSeekCore"]),
    ]
)
