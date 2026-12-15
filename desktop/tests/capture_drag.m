// No NSApplication, real windows, system input or native drag in this test.
#import "../src-tauri/src/capture_drag.m"
#include <assert.h>

@interface TestWindow : NSObject
@property(getter=isVisible) BOOL visible;
@end
@implementation TestWindow
@end

@interface TestPress : NSObject
@property NSEventType type;
@property NSEventModifierFlags modifierFlags;
@property NSTimeInterval timestamp;
@property(weak) NSWindow *window;
@end
@implementation TestPress
@end

static NSEvent *press(NSWindow *window, NSEventType type, NSEventModifierFlags flags) {
    TestPress *event = [TestPress new];
    event.type = type;
    event.modifierFlags = flags;
    event.timestamp = 100;
    event.window = window;
    return (NSEvent *)event;
}

int main(void) {
    @autoreleasepool {
        TestWindow *popup = [TestWindow new], *other = [TestWindow new];
        popup.visible = other.visible = YES;
        capture = (NSWindow *)popup;
        NSEvent *down = press(capture, NSEventTypeLeftMouseDown, 0);
        observePress(down);
        assert(takePress(capture, 1, 100.01) == down);
        assert(!takePress(capture, 1, 100.02));
        for (NSUInteger buttons = 0; buttons <= 3; buttons++) {
            if (buttons == 1) continue;
            observePress(down);
            assert(!takePress(capture, buttons, 100));
            assert(!takePress(capture, 1, 100));
        }
        for (NSEvent *invalid in @[
            press(capture, NSEventTypeLeftMouseUp, 0),
            press(capture, NSEventTypeRightMouseDown, 0),
            press(capture, NSEventTypeOtherMouseDown, 0),
            press(capture, NSEventTypeLeftMouseDown, NSEventModifierFlagControl),
            press((NSWindow *)other, NSEventTypeLeftMouseDown, 0)
        ]) {
            observePress(down);
            observePress(invalid);
            assert(!takePress(capture, 1, 100));
        }
        observePress(down);
        assert(!takePress((NSWindow *)other, 1, 100));
        observePress(down);
        popup.visible = NO;
        assert(!takePress(capture, 1, 100));
        popup.visible = YES;
        observePress(down);
        assert(!takePress(capture, 1, 100.76));
        observePress(down);
        assert(!takePress(capture, 1, 99));
        observePress(down);
        capture_drag_clear();
        assert(!takePress(capture, 1, 100));
        observePress(down);
        NSEvent *next = press(capture, NSEventTypeLeftMouseDown, 0);
        observePress(next);
        assert(takePress(capture, 1, 100.1) == next);
        observePress(next);
        capture_drag_uninstall();
        assert(!pending && !capture);
        puts("PASS capture press identity, filtering, release, expiry, replacement and teardown");
    }
}
