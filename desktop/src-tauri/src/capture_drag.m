#import <AppKit/AppKit.h>

// WKWebView dispatches the command after mouseDown. At that point
// NSApp.currentEvent can be an AppKit event at the window's origin.
// Keep the actual press on the main thread until the DOM approves the hit.
static __weak NSWindow *capture;
static id monitor;
static NSEvent *pending;
static const NSTimeInterval maxAge = 0.75;

void capture_drag_clear(void) {
    pending = nil;
}

static void observePress(NSEvent *event) {
    capture_drag_clear();
    if (event.type != NSEventTypeLeftMouseDown || !capture || event.window != capture ||
        (event.modifierFlags & NSEventModifierFlagControl)) {
        return;
    }
    pending = event;
    // Input and button presses don't produce a command. Bound their lifetime
    // even if AppKit consumes mouseUp, without clearing a subsequent press.
    __weak NSEvent *press = event;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(maxAge * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        if (pending == press) capture_drag_clear();
    });
}

static NSEvent *takePress(NSWindow *window, NSUInteger buttons, NSTimeInterval now) {
    NSEvent *event = pending;
    capture_drag_clear();
    if (!event || !window || event.window != window || !window.visible || buttons != 1) {
        return nil;
    }
    NSTimeInterval age = now - event.timestamp;
    return age >= 0 && age <= maxAge ? event : nil;
}

void capture_drag_start(void) {
    NSWindow *window = capture;
    NSEvent *event = takePress(window, NSEvent.pressedMouseButtons,
                               NSProcessInfo.processInfo.systemUptime);
    if (event) [window performWindowDragWithEvent:event];
}

void capture_drag_install(void *window) {
    capture = (__bridge NSWindow *)window;
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:
        NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp |
        NSEventMaskRightMouseDown | NSEventMaskOtherMouseDown
        handler:^NSEvent *(NSEvent *event) {
            observePress(event);
            return event;
        }];
}

void capture_drag_uninstall(void) {
    if (monitor) [NSEvent removeMonitor:monitor];
    monitor = nil;
    capture_drag_clear();
    capture = nil;
}
