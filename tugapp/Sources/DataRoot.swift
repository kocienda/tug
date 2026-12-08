import Foundation

/// Which `Tug/` data root an environment selects — the pure half of
/// `InstanceConfig.baseDataDir`, kept apart so the unit tests can compile it
/// without the rest of the app.
///
/// Mirrors `tugcore::instance::base_data_dir`: a non-empty `TUG_DATA_DIR`
/// moves the root to `<TUG_DATA_DIR>/Tug`. Here it does so only beside the
/// app-test harness marker, `TUGAPP_TEST_SOCKET`, the same gate
/// `InstanceConfig.instanceId` puts on `TUG_INSTANCE_ID`: `.cargo/config.toml`
/// sets `TUG_DATA_DIR` for every cargo-driven process and `open` carries the
/// caller's environment into the app it launches, so an ungated read would
/// move a hand-launched build's data out from under the user.
enum DataRoot {
    /// Kept in sync with `tugcore::instance::ENV_DATA_DIR`.
    static let envDataDir = "TUG_DATA_DIR"

    /// Kept in sync with `InstanceConfig.envTestSocket`.
    static let envTestSocket = "TUGAPP_TEST_SOCKET"

    /// `<TUG_DATA_DIR>/Tug` when the harness marker and a non-empty
    /// `TUG_DATA_DIR` are both present, else `platformRoot`.
    static func resolve(env: [String: String], platformRoot: URL) -> URL {
        if env[envTestSocket] != nil,
           let override = env[envDataDir],
           !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
                .appendingPathComponent("Tug", isDirectory: true)
        }
        return platformRoot
    }
}
