import AppKit
import UserNotifications

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let center = UNUserNotificationCenter.current()
let args = Array(CommandLine.arguments.dropFirst())

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func deliver() {
    let content = UNMutableNotificationContent()
    let identifier: String
    if args == ["--test"] {
        content.title = "Проверка уведомлений"
        content.body = "Напоминания о намазе теперь приходят от MainStorage."
        identifier = "notification-test"
    } else if args.count == 3 {
        content.title = "Время намаза"
        content.body = "\(args[0]) · \(args[1]) МСК"
        identifier = "\(args[2])-\(args[0])"
    } else {
        fail("Unknown arguments")
    }
    center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil)) { error in
        if let error = error { fail(error.localizedDescription) }
        exit(0)
    }
}

center.getNotificationSettings { settings in
    if args == ["--status"] {
        print("authorization=\(settings.authorizationStatus.rawValue) alerts=\(settings.alertSetting.rawValue)")
        exit(0)
    }
    if args == ["--test"] && settings.authorizationStatus == .notDetermined {
        center.requestAuthorization(options: [.alert]) { allowed, error in
            if !allowed { fail(error?.localizedDescription ?? "Notifications not authorized") }
            deliver()
        }
    } else if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
        deliver()
    } else {
        fail("Notifications not authorized")
    }
}
application.run()
