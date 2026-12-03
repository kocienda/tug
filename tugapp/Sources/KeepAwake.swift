import Foundation
import IOKit.ps
import IOKit.pwr_mgt

/// The power facts the decision reads, from IOKit's power-source info.
struct PowerFacts: Equatable {
    var onCharger: Bool
    /// The internal battery's charge in percent; nil when there is none.
    var level: Int?

    var hasBattery: Bool { level != nil }

    static func read() -> PowerFacts {
        guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue() else {
            return PowerFacts(onCharger: true, level: nil)
        }
        let providing = IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String?
        let onCharger = providing != kIOPMBatteryPowerKey
        var level: Int?
        let sources = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] ?? []
        for source in sources {
            guard
                let description = IOPSGetPowerSourceDescription(info, source)?.takeUnretainedValue()
                    as? [String: Any],
                description[kIOPSTypeKey] as? String == kIOPSInternalBatteryType,
                let current = description[kIOPSCurrentCapacityKey] as? Int,
                let max = description[kIOPSMaxCapacityKey] as? Int, max > 0
            else { continue }
            level = current * 100 / max
        }
        return PowerFacts(onCharger: onCharger, level: level)
    }
}

/// Holds or releases `PreventUserIdleSystemSleep` as tugcast asks and the
/// battery allows, and reports what tugcast needs back: whether the hold was
/// let go for a low battery, and whether there is a battery at all. Main
/// thread only.
final class KeepAwakeController {
    /// What the app tells tugcast: the floor it let go below (nil when it
    /// did not), and whether the Mac has a battery.
    typealias Report = (_ lowBatteryFloor: Int?, _ hasBattery: Bool) -> Void

    private let report: Report
    private var wanted = false
    private var floor: Int? = 20
    private var assertion: IOPMAssertionID?
    private var droppedForBattery = false
    private var runLoopSource: CFRunLoopSource?

    init(report: @escaping Report) {
        self.report = report
    }

    /// tugcast's `keep_awake` message.
    func update(on: Bool, batteryFloor: Int?) {
        wanted = on
        floor = batteryFloor
        if on { observePower() }
        apply(reportAlways: true)
    }

    /// Release the hold: the app is quitting.
    func releaseAll() {
        wanted = false
        release()
        if let source = runLoopSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .defaultMode)
            runLoopSource = nil
        }
    }

    private func apply(reportAlways: Bool = false) {
        let facts = PowerFacts.read()
        let hold = KeepAwakeDecision.hold(
            wanted: wanted,
            onCharger: facts.onCharger,
            level: facts.level,
            floor: floor,
            wasHeld: !droppedForBattery
        )
        let wasDropped = droppedForBattery
        // The hold is let go for the battery only when it was wanted and the
        // charger and the floor did not keep it.
        droppedForBattery = wanted && !hold
        if hold { take() } else { release() }
        if reportAlways || wasDropped != droppedForBattery {
            report(droppedForBattery ? floor : nil, facts.hasBattery)
        }
    }

    private func take() {
        guard assertion == nil else { return }
        var id = IOPMAssertionID(0)
        let result = IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn),
            "Tug is waiting to resume after a usage limit" as CFString,
            &id
        )
        if result == kIOReturnSuccess {
            assertion = id
            TugLog.info("keep-awake", "holding")
        } else {
            TugLog.warn("keep-awake", "assertion refused", [TugLog.field("result", Int(result))])
        }
    }

    private func release() {
        guard let id = assertion else { return }
        IOPMAssertionRelease(id)
        assertion = nil
        TugLog.info("keep-awake", "released")
    }

    /// Power-source changes arrive as run-loop notifications; there is no
    /// polling.
    private func observePower() {
        guard runLoopSource == nil else { return }
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard
            let source = IOPSNotificationCreateRunLoopSource({ context in
                guard let context else { return }
                Unmanaged<KeepAwakeController>.fromOpaque(context).takeUnretainedValue().apply()
            }, context)?.takeRetainedValue()
        else { return }
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .defaultMode)
        runLoopSource = source
    }
}
