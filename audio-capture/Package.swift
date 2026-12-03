// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "audio-capture",
    platforms: [.macOS(.v13)],
    targets: [
        // The live echo canceller, a Rust static library that
        // scripts/build-sidecar.sh builds into .build/echo-live first.
        .systemLibrary(name: "HumlaEchoLive", path: "Sources/HumlaEchoLive"),
        // Foundation only, so `swift test` runs it without a microphone.
        .target(name: "CaptureCore", path: "Sources/CaptureCore"),
        .testTarget(name: "CaptureCoreTests", dependencies: ["CaptureCore"], path: "Tests/CaptureCoreTests"),
        .executableTarget(
            name: "audio-capture",
            dependencies: ["HumlaEchoLive", "CaptureCore"],
            path: "Sources/audio-capture",
            linkerSettings: [
                .unsafeFlags(["-L", Context.packageDirectory + "/.build/echo-live"]),
                // Embed Info.plist into the binary's __TEXT,__info_plist
                // section so LSUIElement is in effect before AppKit
                // initializes. Without this, NSApplication.shared briefly
                // registers a Dock icon before setActivationPolicy(.prohibited)
                // takes hold on some macOS versions — the tester saw multiple
                // Humla icons flash in the Dock each time a permission status
                // check spawned the sidecar.
                .unsafeFlags([
                    "-Xlinker", "-sectcreate",
                    "-Xlinker", "__TEXT",
                    "-Xlinker", "__info_plist",
                    "-Xlinker", "Info.plist",
                ])
            ]
        )
    ]
)
