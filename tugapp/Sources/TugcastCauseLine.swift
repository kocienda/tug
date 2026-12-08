import Foundation

/// Reads tugcast's stderr a line at a time and says when a line gives the
/// reason tugcast is about to die, as the one line a stall message can show.
///
/// Two things are a reason. A fatal error tugcast says for itself is one line,
/// `tugcast: error: …`. A panic is Rust's default report, which is two lines,
/// `thread 'main' (…) panicked at <file:line:col>:` and then the message; they
/// come out joined. A warning is not a reason.
struct TugcastCauseLine {
    private var head: String?

    /// Take one stderr line, already trimmed. The reason it completes, if any.
    mutating func take(_ line: String) -> String? {
        if let head {
            self.head = nil
            return "\(head) \(line)"
        }
        if line.contains("panicked at") {
            if line.hasSuffix(":") {
                head = line
                return nil
            }
            return line
        }
        return line.hasPrefix("tugcast: error:") ? line : nil
    }
}
