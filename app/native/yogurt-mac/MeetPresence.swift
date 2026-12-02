import AppKit
import ApplicationServices

// Read only the current Meet page's call controls. Leaving the tab, an AX timeout, or
// denied Automation is unknown. Only a successful check of the tracked room can end it.
let meetBrowsers: Set<String> = ["com.google.Chrome", "company.thebrowser.Browser", "com.ardia.browser", "company.thebrowser.dia", "com.microsoft.edgemac", "com.brave.Browser", "com.apple.Safari", "org.mozilla.firefox"]

private func roomCode(_ raw: String?) -> String? {
  guard let raw, let url = URL(string: raw), url.scheme == "https", url.host == "meet.google.com" else { return nil }
  let path = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
  return validRoom(path) ? path : nil
}
private func validRoom(_ s: String) -> Bool {
  s.range(of: #"^[a-z]{3}-[a-z]{4}-[a-z]{3}$"#, options: .regularExpression) != nil && s.count == 12
}
private func webURL(_ e: AXUIElement) -> String? {
  let value = axAttr(e, kAXURLAttribute)
  return (value as? URL)?.absoluteString ?? axText(value)
}

// Search browser chrome only until the top-level page. Never traverse other pages' content.
private func meetPage(_ w: AXUIElement, documentRoom: String?) -> (AXUIElement, String)? {
  var queue = [w], i = 0
  while i < queue.count && i < 240 {
    let node = queue[i]; i += 1
    if axText(axAttr(node, kAXRoleAttribute)) == "AXWebArea" {
      let url = webURL(node)
      if let room = url == nil ? documentRoom : roomCode(url) { return (node, room) }
      continue
    }
    if queue.count < 400 {
      queue += ((axAttr(node, kAXChildrenAttribute) as? [AXUIElement]) ?? []).prefix(400 - queue.count)
    }
  }
  return nil
}

private func callButtons(_ page: AXUIElement) -> String? {
  let (err, buttons) = searchButtons(page)
  var nodes = err == .success ? buttons : [page]
  var i = 0, lobby = false
  let deadline = ProcessInfo.processInfo.systemUptime + 0.45
  while i < nodes.count && ProcessInfo.processInfo.systemUptime < deadline {
    let button = nodes[i]; i += 1
    if err != .success {
      if nodes.count < 650 { nodes += ((axAttr(button, kAXChildrenAttribute) as? [AXUIElement]) ?? []).prefix(650 - nodes.count) }
      if axText(axAttr(button, kAXRoleAttribute)) != "AXButton" { continue }
    }
    for key in [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute] as [String] {
      guard let raw = axText(axAttr(button, key)) else { continue }
      let label = raw.components(separatedBy: " (").first?.lowercased() ?? ""
      if ["leave call", "leave meeting", "abbandona la chiamata", "quitter l’appel", "salir de la llamada"].contains(label) { return "active" }
      if ["rejoin", "rejoin meeting", "rientra", "volver a unirme"].contains(label) { return "ended" }
      if ["join now", "ask to join", "partecipa", "chiedi di partecipare"].contains(label) { lobby = true }
    }
  }
  return lobby ? "lobby" : nil
}

// Ask the browser for a count, after the room was confirmed and only with existing permission.
// A tab can be in another window. A failed or unsupported inventory never means it closed.
private func stillHasRoom(_ id: String, _ room: String) -> Bool? {
  guard id != "org.mozilla.firefox", automation(id, ask: false) == "granted" else { return nil }
  // Arc also exposes tabs in other Spaces. Switching Spaces can hide a live meeting.
  let others = id == "company.thebrowser.Browser" ? """
          repeat with sp in every space of w
            if (count of (tabs of sp whose URL starts with "https://meet.google.com/\(room)")) > 0 then return 1
          end repeat
    """ : ""
  let script = """
    with timeout of 1 seconds
      tell application id "\(id)"
        repeat with w in every window
          if (count of (tabs of w whose URL starts with "https://meet.google.com/\(room)")) > 0 then return 1
          \(others)
        end repeat
        return 0
      end tell
    end timeout
    """
  var err: NSDictionary?
  guard let reply = NSAppleScript(source: script)?.executeAndReturnError(&err), err == nil else { return nil }
  return reply.int32Value == 1
}

private var inventoriedRoom: String?
private var inventoryAttempt: (key: String, time: TimeInterval)?

private func meetStatus(_ target: [String: String]) -> [String: String] {
  let tracked = target["room"].flatMap { validRoom($0) ? $0 : nil }
  guard let id = target["bundleId"] ?? NSWorkspace.shared.frontmostApplication?.bundleIdentifier,
        meetBrowsers.contains(id) else { return [:] }
  func result(_ room: String, _ state: String) -> [String: String] {
    ["bundleId": id, "room": room, "state": state]
  }
  guard let proc = NSRunningApplication.runningApplications(withBundleIdentifier: id).first else {
    return tracked.map { result($0, "closed") } ?? [:]
  }
  if AXIsProcessTrusted() {
    let app = AXUIElementCreateApplication(proc.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.12)
    if let focused = axAttr(app, kAXFocusedWindowAttribute), CFGetTypeID(focused) == AXUIElementGetTypeID() {
      let win = focused as! AXUIElement
      // Chromium builds richer page trees on demand. Request one only for a candidate call window.
      let title = axText(axAttr(win, kAXTitleAttribute)) ?? ""
      var documentRoom = roomCode(axText(axAttr(win, kAXDocumentAttribute)))
      let candidate = isMeetTitle(title) || documentRoom != nil
      if candidate {
        askTree(app, proc, force: true)
        if chromium.contains(id) { AXUIElementSetAttributeValue(win, "AXManualAccessibility" as CFString, kCFBooleanTrue) }
      }
      // Some browsers expose just their app name as the window title.
      let generic = title.isEmpty || title == proc.localizedName
      if documentRoom == nil && (candidate || generic) && id != "org.mozilla.firefox" && automation(id, ask: false) == "granted" {
        // Some browsers omit AXURL from the active web area. Use the same window's active tab.
        let tab = id == "com.apple.Safari" ? "current tab" : "active tab"
        let script = "with timeout of 1 seconds\ntell application id \"\(id)\" to get URL of \(tab) of front window\nend timeout"
        var error: NSDictionary?
        documentRoom = roomCode(NSAppleScript(source: script)?.executeAndReturnError(&error).stringValue)
      }
      if (candidate || generic), let (page, room) = meetPage(win, documentRoom: documentRoom), tracked == nil || tracked == room,
         let state = callButtons(page) {
        // Some browsers expose a partial AppleScript tab collection. Trust disappearance only
        // after that same collection positively located this room in the first place.
        if state == "active" {
          let key = id + room, now = ProcessInfo.processInfo.systemUptime
          if inventoriedRoom != key && (inventoryAttempt?.key != key || now - (inventoryAttempt?.time ?? 0) >= 30) {
            inventoryAttempt = (key, now)
            if stillHasRoom(id, room) == true { inventoriedRoom = key }
          }
        }
        return result(room, state)
      }
    }
  }
  if let room = tracked, let present = stillHasRoom(id, room) {
    if present { inventoriedRoom = id + room; return result(room, "open") }
    if inventoriedRoom == id + room { return result(room, "closed") }
  }
  return [:]
}

// One long-lived helper, polled only when the watcher needs Meet evidence. Room codes are transient.
func watchMeetPresence() {
  defer { resetTrees() }
  while let line = readLine() {
    autoreleasepool {
      let request = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: String]
      let response = request.map(meetStatus) ?? [:]
      let data = (try? JSONSerialization.data(withJSONObject: response)) ?? Data("{}".utf8)
      FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
    }
  }
}
