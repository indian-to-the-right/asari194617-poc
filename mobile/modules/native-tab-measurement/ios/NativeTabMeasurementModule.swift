import ExpoModulesCore
import UIKit

public final class NativeTabMeasurementModule: Module {
  public func definition() -> ModuleDefinition {
    Name("YorimichiNativeTabs")

    AsyncFunction("measure") { (overlayTag: Int, identifier: String, title: String) -> [String: Double]? in
      MainActor.assumeIsolated {
        guard let overlay = self.appContext?.findView(withTag: overlayTag, ofType: UIView.self),
              let frame = measureTab(identifier: identifier, title: title, in: overlay) else {
          return nil
        }
        return ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
      }
    }.runOnQueue(.main)
  }
}

@MainActor
private func measureTab(identifier: String, title: String, in overlay: UIView) -> CGRect? {
  guard let overlayWindow = overlay.window, let scene = overlayWindow.windowScene else {
    return nil
  }

  // React Native may display the overlay in a different window in the same scene.
  let windows = [overlayWindow] + scene.windows.filter { $0 !== overlayWindow && !$0.isHidden }
  let screenSpace = scene.screen.coordinateSpace
  for window in windows {
    guard let controller = findTabController(in: window.rootViewController, window: window),
          let tabFrame = renderedTabFrame(identifier: identifier, title: title, controller: controller, window: window),
          !tabFrame.isNull, !tabFrame.isEmpty, !tabFrame.isInfinite else {
      continue
    }
    let screenFrame = window.convert(tabFrame, to: screenSpace)
    let overlayWindowFrame = overlayWindow.convert(screenFrame, from: screenSpace)
    let frame = overlay.convert(overlayWindowFrame, from: overlayWindow).intersection(overlay.bounds)
    if !frame.isNull && !frame.isEmpty {
      return frame.offsetBy(dx: -overlay.bounds.minX, dy: -overlay.bounds.minY)
    }
  }
  return nil
}

@MainActor
private func findTabController(in controller: UIViewController?, window: UIWindow) -> UITabBarController? {
  guard let controller, let view = controller.viewIfLoaded, view.window === window, !view.isHidden else {
    return nil
  }
  if let tabs = controller as? UITabBarController {
    return tabs
  }
  if let navigation = controller as? UINavigationController {
    return findTabController(in: navigation.topViewController, window: window)
  }
  return controller.children.reversed().lazy.compactMap { findTabController(in: $0, window: window) }.first
}

@MainActor
private func renderedTabFrame(
  identifier: String,
  title: String,
  controller: UITabBarController,
  window: UIWindow
) -> CGRect? {
  if #available(iOS 18.0, *) {
    let tabs = controller.tabs
    if let item = tabs.first(where: { $0.accessibilityIdentifier == identifier })
       ?? tabs.first(where: { $0.title == title }),
       let frame = item.frame(in: window), !frame.isEmpty, !frame.isNull {
      return frame
    }
  }

  if #available(iOS 17.0, *) {
    let items = controller.tabBar.items ?? []
    let item = items.first { $0.accessibilityIdentifier == identifier }
      ?? items.first { $0.title == title }
    return item?.frame(in: window)
  }
  return nil
}
