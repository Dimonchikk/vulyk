// «Вулик» для Mac: власне вікно й сервер усередині програми.
import Cocoa
import WebKit

let address = URL(string: "http://127.0.0.1:4317/")!
let node = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node").path
let home = FileManager.default.homeDirectoryForCurrentUser.path
let dataFolder = home + "/Library/Application Support/Vulyk"

final class App: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var errors = Data()
    var started = Date()
    var misses = 0
    var watch: Timer?
    var quitting = false
    var signals: [DispatchSourceSignal] = []

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        buildWindow()
        for s in [SIGTERM, SIGINT] {
            signal(s, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: s, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume(); signals.append(source)
        }
        stopLeftovers()
        // «Вулик» уже могли запустити з архіву: тоді показуємо його, а не заважаємо.
        ping { running in
            if running { self.web.load(URLRequest(url: address)) } else { self.startServer() }
            self.watch = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in self.checkServer() }
        }
    }

    // Чужий «Вулик», який ми показували, могли закрити: тоді запускаємо свій.
    func checkServer() {
        guard server == nil, !quitting else { return }
        ping { running in
            self.misses = running ? 0 : self.misses + 1
            if self.misses >= 2, self.server == nil, !self.quitting { self.misses = 0; self.startServer() }
        }
    }

    func startServer(reload: Bool = true) {
        errors = Data(); started = Date()
        try? FileManager.default.createDirectory(atPath: dataFolder, withIntermediateDirectories: true)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = ["server.js"]
        p.currentDirectoryURL = Bundle.main.resourceURL!.appendingPathComponent("app")
        var env = ProcessInfo.processInfo.environment
        env["VULYK_DATA"] = dataFolder
        // Програми з Finder не бачать PATH із термінала, а Claude Code може лежати саме там.
        env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")
        p.environment = env
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = FileHandle.nullDevice
        let pipe = Pipe(); p.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            DispatchQueue.main.async { if self.errors.count < 1500 { self.errors.append(d) } }
        }
        p.terminationHandler = { p in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                if self.quitting { return }
                self.server = nil
                // Попрацював і впав: піднімаємо знову, сторінка під'єднається сама. Не зміг запуститися: показуємо чому.
                if Date().timeIntervalSince(self.started) > 10 { return self.startServer(reload: false) }
                self.ping { running in if !running { self.fail(String(decoding: self.errors, as: UTF8.self)) } }
            }
        }
        do { try p.run() } catch { return fail(error.localizedDescription) }
        server = p
        if reload { waitAndLoad(100) }
    }

    func waitAndLoad(_ left: Int) {
        ping { running in
            if running { self.web.load(URLRequest(url: address)) }
            else if left == 0 { self.fail("Сервер не відповідає.") }
            else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { if !self.quitting { self.waitAndLoad(left - 1) } } }
        }
    }

    func ping(_ done: @escaping (Bool) -> Void) {
        var r = URLRequest(url: address.appendingPathComponent("api/ping")); r.timeoutInterval = 2; r.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: r) { d, _, _ in
            let ok = d.map { String(decoding: $0, as: UTF8.self).contains("vulyk") } ?? false
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    // Сервер цієї ж програми, який лишився після аварійного закриття.
    func stopLeftovers() {
        var all = [pid_t](repeating: 0, count: 8192), path = [CChar](repeating: 0, count: 4096)
        let count = Int(proc_listallpids(&all, Int32(all.count * MemoryLayout<pid_t>.size)))
        guard let real = realpath(node, nil) else { return }
        let own = String(cString: real); free(real)
        let pids = all.prefix(max(0, count)).filter { $0 > 0 && proc_pidpath($0, &path, UInt32(path.count)) > 0 && String(cString: path) == own }
        pids.forEach { kill($0, SIGTERM) }
        for _ in 0..<30 where pids.contains(where: { kill($0, 0) == 0 }) { usleep(100_000) }
        pids.forEach { kill($0, SIGKILL) }
    }

    func fail(_ text: String) {
        quitting = true
        let a = NSAlert(); a.alertStyle = .critical; a.messageText = "Вулик зупинився"; a.informativeText = text
        a.runModal(); NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ note: Notification) {
        quitting = true
        guard let p = server, p.isRunning else { return }
        p.terminate()
        for _ in 0..<50 where p.isRunning { usleep(100_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    }

    // Червона кнопка лише ховає вікно: агенти працюють далі.
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

    func buildWindow() {
        web = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        web.uiDelegate = self; web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.underPageBackgroundColor = .windowBackgroundColor
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Вулик"; window.isReleasedWhenClosed = false; window.minSize = NSSize(width: 420, height: 480)
        window.contentView = web
        window.center(); window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }

    func buildMenu() {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) { let m = NSMenu(title: title); items.forEach(m.addItem); let i = NSMenuItem(); i.submenu = m; bar.addItem(i) }
        func item(_ t: String, _ s: Selector, _ k: String, _ mask: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mask; return i }
        add("Вулик", [item("Про Вулик", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), item("Папка з даними", #selector(openData), ""), .separator(),
                      item("Сховати Вулик", #selector(NSApplication.hide(_:)), "h"), .separator(), item("Завершити Вулик", #selector(NSApplication.terminate(_:)), "q")])
        add("Редагування", [item("Скасувати", Selector(("undo:")), "z"), item("Повторити", Selector(("redo:")), "z", [.command, .shift]), .separator(),
                            item("Вирізати", #selector(NSText.cut(_:)), "x"), item("Копіювати", #selector(NSText.copy(_:)), "c"), item("Вставити", #selector(NSText.paste(_:)), "v"), item("Вибрати все", #selector(NSText.selectAll(_:)), "a")])
        add("Вікно", [item("Оновити", #selector(reload), "r"), item("Згорнути", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Закрити вікно", #selector(NSWindow.performClose(_:)), "w"), item("На весь екран", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        NSApp.mainMenu = bar
    }
    @objc func openData() { NSWorkspace.shared.open(URL(fileURLWithPath: dataFolder)) }
    @objc func reload() { web.load(URLRequest(url: address)) }

    // Посилання назовні відкриваються у звичайному браузері.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url, u.scheme == "http" || u.scheme == "https", u.host != address.host || u.port != address.port else { return decisionHandler(.allow) }
        NSWorkspace.shared.open(u); decisionHandler(.cancel)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, ["http", "https"].contains(u.scheme) { NSWorkspace.shared.open(u) }
        return nil
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        if (e as NSError).domain == NSURLErrorDomain, (e as NSError).code != NSURLErrorCancelled { waitAndLoad(100) }
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { reload() }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel(); panel.allowsMultipleSelection = p.allowsMultipleSelection; panel.canChooseDirectories = p.allowsDirectories
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "Так"); a.addButton(withTitle: "Скасувати")
        a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = m; a.beginSheetModal(for: window) { _ in completionHandler() }
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
