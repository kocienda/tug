/// Keeping the Mac awake while an auto-resume waits for a usage limit to
/// reset, gated by the battery.
///
/// tugcast decides whether keep-awake is *wanted* — the setting is on and a
/// resume is armed — and sends `keep_awake { on, battery_floor }`. The app
/// owns the battery facts, so it decides whether to *hold*: on the charger,
/// with the floor at Never, or at or above the floor. Once let go for the
/// battery, the hold comes back only on the charger or `rearmMargin` points
/// above the floor, so a battery hovering at the line does not flap the
/// assertion.
enum KeepAwakeDecision {
    /// Points above the floor the charge must climb before a hold let go for
    /// the battery is taken again.
    static let rearmMargin = 5

    /// Whether to hold the Mac awake.
    ///
    /// - Parameters:
    ///   - wanted: tugcast's ask.
    ///   - onCharger: the Mac is drawing AC power.
    ///   - level: the charge in percent, or nil on a Mac with no battery.
    ///   - floor: the setting's floor in percent, or nil for Never.
    ///   - wasHeld: false only when the hold was last let go for the battery.
    static func hold(wanted: Bool, onCharger: Bool, level: Int?, floor: Int?, wasHeld: Bool) -> Bool {
        guard wanted else { return false }
        guard !onCharger, let floor, let level else { return true }
        return wasHeld ? level >= floor : level >= floor + rearmMargin
    }
}
