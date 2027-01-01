// ---- Meydan: app shell (added to AppDelegate.swift by setup-mac.sh) -------------------------------
// keepAwake: native.js keeps the screen on while a game is open (idle timer), and lets it sleep again
// after three minutes without a touch or in the arcade.

@objc(MeydanPlugin)
public class MeydanPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MeydanPlugin"
    public let jsName = "Meydan"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise)
    ]

    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve(["on": on])
        }
    }
}

// The storyboard points at this view controller so the plugin above is registered at start-up.
// Full screen: no status bar, the home indicator fades while playing, and edge swipes need a second
// swipe so fast games are not interrupted by the system gestures.
class MeydanViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(MeydanPlugin())
        webView?.isOpaque = false
        webView?.backgroundColor = UIColor(red: 11/255, green: 12/255, blue: 17/255, alpha: 1)
        webView?.scrollView.backgroundColor = webView?.backgroundColor
    }
    override var prefersStatusBarHidden: Bool { return true }
    override var prefersHomeIndicatorAutoHidden: Bool { return true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { return .all }
}
