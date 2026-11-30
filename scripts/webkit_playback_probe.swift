import AppKit
import WebKit

var resultCode: Int32 = 1
final class Probe: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var webView: WKWebView!
    var window: NSWindow!
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let data = try? JSONSerialization.data(withJSONObject: message.body, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) { print(text); fflush(stdout) }
        if let dict = message.body as? [String: Any], dict["done"] as? Bool == true {
            resultCode = dict["error"] == nil ? 0 : 1
            NSApplication.shared.terminate(nil)
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        window.makeFirstResponder(webView)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                if let event = NSEvent.mouseEvent(with: type, location: NSPoint(x: 100, y: 100), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: self.window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1) { self.window.sendEvent(event) }
            }
        }
    }
    func start(_ path: String) {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "probe")
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 640, height: 480), configuration: config)
        webView.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: -3000, y: -3000, width: 640, height: 480), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = webView
        window.orderFrontRegardless()
        if path.hasPrefix("http") { webView.load(URLRequest(url: URL(string: path)!)) }
        else { webView.loadFileURL(URL(fileURLWithPath: path), allowingReadAccessTo: URL(fileURLWithPath: path).deletingLastPathComponent()) }
    }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let probe = Probe()
probe.start(CommandLine.arguments[1])
DispatchQueue.main.asyncAfter(deadline: .now() + 40) { print("{\"done\":true,\"error\":\"Native playback probe timed out\"}"); app.terminate(nil) }
app.run()

exit(resultCode)
