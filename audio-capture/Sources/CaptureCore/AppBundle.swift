import Foundation

public enum AppBundle {
    /// The outermost app bundle around `executable`, as a helper's executable
    /// sits inside its app's bundle. `nil` outside the places apps are
    /// installed: reading a bundle in Documents, Downloads, on a removable
    /// volume and the like raises macOS's privacy prompt.
    public static func path(containing executable: String, home: String) -> String? {
        let roots = ["/Applications/", "/System/", "/Library/", "/private/var/folders/", home + "/Applications/"]
        guard roots.contains(where: { executable.hasPrefix($0) }),
              let app = executable.range(of: ".app/") else { return nil }
        return String(executable[..<app.lowerBound]) + ".app"
    }
}
