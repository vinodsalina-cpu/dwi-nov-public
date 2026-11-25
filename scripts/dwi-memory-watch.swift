import Dispatch
import Foundation

// Warnings only: earlyoom is always run in dry-run mode and never kills tasks.
// macOS supplies its own pressure levels; no additional host thresholds are set.
func notify(_ message: String) {
    let line = "\(Date()): \(message)\n"
    FileHandle.standardOutput.write(Data(line.utf8))
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
    p.arguments = ["-e", "display notification \"\(message)\" with title \"DWI test memory\""]
    try? p.run()
}

let host = DispatchSource.makeMemoryPressureSource(eventMask: [.warning, .critical], queue: .global())
host.setEventHandler {
    if host.data.contains(.critical) { notify("macOS reports critical memory pressure") }
    else if host.data.contains(.warning) { notify("macOS reports memory pressure") }
}
host.resume()

let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "dwi.memory.poll"))
var wasLow = false
var lastOOM: Int?
var lastMax: Int?
var failed = false
timer.schedule(deadline: .now(), repeating: .seconds(30))
timer.setEventHandler {
    let p = Process()
    let output = Pipe()
    p.executableURL = URL(fileURLWithPath: "/usr/local/bin/container")
    p.arguments = ["exec", "codex-vscode-linux", "sh", "-c", "command -v earlyoom >/dev/null || exit 1; cat /sys/fs/cgroup/memory.events || exit 1; timeout 1 earlyoom --dryrun -s 100 -r 0 2>&1 | grep -m 1 'low memory!' || true"]
    p.standardOutput = output
    p.standardError = Pipe()
    do {
        try p.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else {
            if !failed { notify("Container memory monitoring is unavailable") }
            failed = true
            return
        }
        failed = false
        let text = String(decoding: data, as: UTF8.self)
        let low = text.contains("low memory!")
        if low && !wasLow { notify("Container memory is low; an OOM may be imminent") }
        wasLow = low
        let oom = text.split(separator: "\n").compactMap { line -> Int? in
            let parts = line.split(separator: " ")
            return parts.count == 2 && parts[0] == "oom" ? Int(parts[1]) : nil
        }.first
        if let oom, let previous = lastOOM, oom > previous { notify("Container reported an OOM event") }
        if let oom { lastOOM = oom }
        let maxEvents = text.split(separator: "\n").compactMap { line -> Int? in
            let parts = line.split(separator: " ")
            return parts.count == 2 && parts[0] == "max" ? Int(parts[1]) : nil
        }.first
        if let maxEvents, let previous = lastMax, maxEvents > previous { notify("Container reached its memory limit; memory was reclaimed or an allocation failed") }
        if let maxEvents { lastMax = maxEvents }
    } catch {
        if !failed { notify("Container memory monitoring is unavailable") }
        failed = true
    }
}
timer.resume()
dispatchMain()
