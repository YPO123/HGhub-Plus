#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreHaptics/CoreHaptics.h>
#import <objc/runtime.h>

static WKWebView *HGFindWebView(UIView *view) {
  if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
  for (UIView *child in view.subviews) {
    WKWebView *found = HGFindWebView(child);
    if (found) return found;
  }
  return nil;
}

static NSInteger HGHorizontalBar(__unused id self, __unused SEL cmd) API_AVAILABLE(ios(27.1)) {
  return UIVerticalBarBehaviorDisabled;
}

static char HGCleanStatusKey;
static char HGLandscapeOverrideKey;
static char HGOrientationTicketKey;
static char HGHingePresentKey;

static void HGSyncWebHinge(WKWebView *web, UIViewController *controller) {
  NSInteger hinge = [objc_getAssociatedObject(controller, &HGHingePresentKey) integerValue];
  BOOL closed = NO;
  if (@available(iOS 27.1, *)) closed = hinge == UIHingeStatusClosed;
  NSString *script = [NSString stringWithFormat:
    @"document.documentElement.toggleAttribute('data-hghub-horizontal', %@);document.documentElement.toggleAttribute('data-hghub-closed', %@)",
    hinge ? @"true" : @"false", closed ? @"true" : @"false"];
  [web evaluateJavaScript:script completionHandler:nil];
}

static BOOL HGPrefersStatusBarHidden(id controller, __unused SEL cmd) {
  return [objc_getAssociatedObject(controller, &HGCleanStatusKey) boolValue];
}

static BOOL HGUsesInnerScreen(id controller) {
  if (@available(iOS 27.1, *)) {
    NSInteger hinge = [objc_getAssociatedObject(controller, &HGHingePresentKey) integerValue];
    return hinge == UIHingeStatusFullyOpen || hinge == UIHingeStatusPartiallyOpen;
  }
  return NO;
}

static BOOL HGAllowsAutorotation(__unused id controller, __unused SEL cmd) { return YES; }
static BOOL HGPrefersOrientationLocked(__unused id controller, __unused SEL cmd) { return NO; }

static UIInterfaceOrientationMask HGSupportedOrientations(id controller, __unused SEL cmd) {
  if (HGUsesInnerScreen(controller)) return UIInterfaceOrientationMaskPortrait | UIInterfaceOrientationMaskLandscape;
  if ([objc_getAssociatedObject(controller, &HGLandscapeOverrideKey) boolValue]) return UIInterfaceOrientationMaskLandscape;
  return UIInterfaceOrientationMaskPortrait;
}

static void HGOrientationReply(WKWebView *web, NSString *request, BOOL ok) {
  if (!request) return;
  NSData *data = [NSJSONSerialization dataWithJSONObject:@[request, @(ok)] options:0 error:nil];
  NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  [web evaluateJavaScript:[NSString stringWithFormat:@"window.hgOrientationResult?.(...%@)", json] completionHandler:nil];
}

static void HGRequestGeometry(UIViewController *root, UIInterfaceOrientationMask mask, void (^failure)(NSError *)) {
  [root setNeedsUpdateOfSupportedInterfaceOrientations];
  UIWindowScene *scene = root.view.window.windowScene;
  if (!scene) {
    if (failure) failure([NSError errorWithDomain:@"HGOrientation" code:1 userInfo:nil]);
    return;
  }
  [scene requestGeometryUpdateWithPreferences:[[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:mask] errorHandler:failure];
}

static void HGRequestPlaybackRotation(UIViewController *root, WKWebView *web, NSString *request, BOOL landscape) {
  BOOL wasForced = [objc_getAssociatedObject(root, &HGLandscapeOverrideKey) boolValue];
  objc_setAssociatedObject(root, &HGOrientationTicketKey, request, OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(root, &HGLandscapeOverrideKey, @(landscape && !HGUsesInnerScreen(root)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (!landscape) {
    if (wasForced || HGUsesInnerScreen(root)) HGRequestGeometry(root, HGSupportedOrientations(root, NULL), nil);
    HGOrientationReply(web, request, YES);
    return;
  }
  void (^finish)(BOOL) = ^(BOOL ok) {
    if (![objc_getAssociatedObject(root, &HGOrientationTicketKey) isEqual:request]) return;
    objc_setAssociatedObject(root, &HGOrientationTicketKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
    if (!ok) {
      objc_setAssociatedObject(root, &HGLandscapeOverrideKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [root setNeedsUpdateOfSupportedInterfaceOrientations];
    }
    if (ok && HGUsesInnerScreen(root)) {
      HGRequestGeometry(root, HGSupportedOrientations(root, NULL), nil);
    }
    HGOrientationReply(web, request, ok);
  };
  HGRequestGeometry(root, UIInterfaceOrientationMaskLandscape, ^(NSError *error) {
    NSLog(@"HGNativeChrome: landscape geometry request: %@", error.localizedDescription);
    finish(NO);
  });
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 650 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    finish(UIInterfaceOrientationIsLandscape(root.view.window.windowScene.effectiveGeometry.interfaceOrientation));
  });
}

// Add public UIKit preferences without replacing the Tauri view controller.
static void HGConfigureSystemChrome(UIViewController *controller) {
  if (@available(iOS 26.0, *)) {
    Class base = object_getClass(controller);
    if ([NSStringFromClass(base) hasPrefix:@"HGHoriz_"]) return;
    NSString *name = [@"HGHoriz_" stringByAppendingString:NSStringFromClass(base)];
    Class cls = NSClassFromString(name);
    if (!cls) {
      cls = objc_allocateClassPair(base, name.UTF8String, 0);
      if (!cls) return;
      SEL hidden = @selector(prefersStatusBarHidden);
      class_addMethod(cls, hidden, (IMP)HGPrefersStatusBarHidden,
                      method_getTypeEncoding(class_getInstanceMethod(base, hidden)));
      SEL orientations = @selector(supportedInterfaceOrientations);
      class_addMethod(cls, orientations, (IMP)HGSupportedOrientations,
                      method_getTypeEncoding(class_getInstanceMethod(base, orientations)));
      SEL rotate = @selector(shouldAutorotate);
      class_addMethod(cls, rotate, (IMP)HGAllowsAutorotation,
                      method_getTypeEncoding(class_getInstanceMethod(base, rotate)));
      SEL locked = @selector(prefersInterfaceOrientationLocked);
      class_addMethod(cls, locked, (IMP)HGPrefersOrientationLocked,
                      method_getTypeEncoding(class_getInstanceMethod(base, locked)));
      if (@available(iOS 27.1, *)) {
        SEL horizontal = @selector(preferredVerticalBarBehavior);
        class_addMethod(cls, horizontal, (IMP)HGHorizontalBar,
                        method_getTypeEncoding(class_getInstanceMethod(base, horizontal)));
      }
      objc_registerClassPair(cls);
    }
    object_setClass(controller, cls);
    [controller setNeedsUpdateOfSupportedInterfaceOrientations];
  if (@available(iOS 27.1, *)) [controller setNeedsUpdateOfVerticalBarConfiguration];
  }
}

void HGInstallMigrationCamera(WKWebView *web);
void HGInstallCachedPhotoExport(WKWebView *web);

static char HGVolumeObserverContext;

@interface HGNativeChrome : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) WKWebView *web;
@property(nonatomic, weak) UIWindow *window;
@property(nonatomic) NSMutableArray<UIView *> *overlays;
@property(nonatomic,strong) AVAudioSession *audioSession;
@property(nonatomic,strong) NSTimer *statusTimer;
@property(nonatomic,strong) NSNumber *lastStatusClearance;
@property(nonatomic,strong) CHHapticEngine *hapticEngine;
@property(nonatomic,strong) id<CHHapticPatternPlayer> heldHaptic;
@end

@implementation HGNativeChrome
- (void)watchSystemVolume {
  self.audioSession = AVAudioSession.sharedInstance;
  [self.audioSession addObserver:self forKeyPath:@"outputVolume"
    options:NSKeyValueObservingOptionOld | NSKeyValueObservingOptionNew context:&HGVolumeObserverContext];
}
- (void)publishDuoStatusClearance {
  UIWindow *window=self.window;
  UIViewController *root=window.rootViewController;
  WKWebView *web=self.web;
  if(!window.isKeyWindow||window.windowScene.activationState!=UISceneActivationStateForegroundActive||
     ![web.URL.host isEqualToString:@"localhost"]||
     ![objc_getAssociatedObject(root,&HGHingePresentKey) integerValue])return;
  UIStatusBarManager *status=window.windowScene.statusBarManager;
  CGRect bounds=web.bounds;
  CGRect bar=[window.windowScene.coordinateSpace convertRect:status.statusBarFrame toCoordinateSpace:web];
  CGFloat width=CGRectGetWidth(bounds), end=CGRectGetMaxX(bounds);
  CGFloat clearance=0;
  if (@available(iOS 27.1, *)) {
    CGRect topTrailing=CGRectMake(CGRectGetMidX(bounds),CGRectGetMinY(bounds),width/2,80);
    for (UIViewReservedRegion *region in [web reservedRegionsOfKind:[UIViewReservedRegionKind occlusionRegionKind]]) {
      if (region.isActive && CGRectIntersectsRect(region.frame,topTrailing)) {
        clearance=MAX(clearance,ceil(end-CGRectGetMinX(region.frame)+5));
      }
    }
  }
  // A full-width system status rectangle has no trailing boundary.
  BOOL trailing=width>0&&!CGRectIsEmpty(bar)&&CGRectGetWidth(bar)<width*.50&&
    CGRectGetMaxX(bar)>=end-36&&CGRectGetMinX(bar)>=CGRectGetMidX(bounds);
  if (trailing) clearance=MAX(clearance,ceil(end-CGRectGetMinX(bar)+8));
  NSNumber *value=@(clearance);
  if([self.lastStatusClearance isEqual:value])return;
  self.lastStatusClearance=value;
  NSString *script=clearance>0?
    [NSString stringWithFormat:@"document.documentElement.style.setProperty('--hg-native-status-right','%.0fpx')",clearance]:
    @"document.documentElement.style.removeProperty('--hg-native-status-right')";
  __weak HGNativeChrome *weakSelf=self;
  [web evaluateJavaScript:script completionHandler:^(id unused,NSError *error){
    HGNativeChrome *chrome=weakSelf;
    if(error&&[chrome.lastStatusClearance isEqual:value])chrome.lastStatusClearance=nil;
  }];
}
- (void)startTrackingDuoStatus {
  __weak HGNativeChrome *weakSelf=self;
  self.statusTimer=[NSTimer timerWithTimeInterval:.22 repeats:YES block:^(NSTimer *timer){
    HGNativeChrome *chrome=weakSelf;
    if(!chrome){[timer invalidate];return;}
    [chrome publishDuoStatusClearance];
  }];
  self.statusTimer.tolerance=.06;
  [NSRunLoop.mainRunLoop addTimer:self.statusTimer forMode:NSRunLoopCommonModes];
}
- (void)dealloc {
  [self.statusTimer invalidate];
  [self.audioSession removeObserver:self forKeyPath:@"outputVolume" context:&HGVolumeObserverContext];
}
- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
  if (context != &HGVolumeObserverContext) {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
    return;
  }
  NSNumber *before = change[NSKeyValueChangeOldKey], *after = change[NSKeyValueChangeNewKey];
  if (![before isKindOfClass:NSNumber.class] || ![after isKindOfClass:NSNumber.class] || [before isEqual:after]) return;
  dispatch_async(dispatch_get_main_queue(), ^{
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
        self.window.windowScene.activationState != UISceneActivationStateForegroundActive ||
        !self.window.isKeyWindow || ![self.web.URL.host isEqualToString:@"localhost"]) return;
    [self.web evaluateJavaScript:@"window.dispatchEvent(new Event('hghub-system-volume-change'))" completionHandler:nil];
  });
}

- (void)playHaptic:(NSString *)action {
  if ([action isEqualToString:@"stop"]) {
    [self.heldHaptic stopAtTime:CHHapticTimeImmediate error:NULL];
    self.heldHaptic=nil;
    return;
  }
  if (UIApplication.sharedApplication.applicationState!=UIApplicationStateActive || !self.window.isKeyWindow) return;
  if ([action isEqualToString:@"tap"]) {
    [[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleSoft] impactOccurred];
    return;
  }
  if (![action isEqualToString:@"hold"] || !CHHapticEngine.capabilitiesForHardware.supportsHaptics) return;
  [self.heldHaptic stopAtTime:CHHapticTimeImmediate error:NULL];
  if (!self.hapticEngine) {
    self.hapticEngine=[[CHHapticEngine alloc] initAndReturnError:NULL];
    self.hapticEngine.playsHapticsOnly=YES;
    self.hapticEngine.autoShutdownEnabled=YES;
  }
  if (![self.hapticEngine startAndReturnError:NULL]) return;
  CHHapticEventParameter *intensity=[[CHHapticEventParameter alloc] initWithParameterID:CHHapticEventParameterIDHapticIntensity value:.55];
  CHHapticEventParameter *sharpness=[[CHHapticEventParameter alloc] initWithParameterID:CHHapticEventParameterIDHapticSharpness value:.26];
  CHHapticEvent *event=[[CHHapticEvent alloc] initWithEventType:CHHapticEventTypeHapticContinuous parameters:@[intensity,sharpness] relativeTime:0 duration:.44];
  CHHapticPattern *pattern=[[CHHapticPattern alloc] initWithEvents:@[event] parameters:@[] error:NULL];
  if (!pattern) return;
  self.heldHaptic=[self.hapticEngine createPlayerWithPattern:pattern error:NULL];
  [self.heldHaptic startAtTime:CHHapticTimeImmediate error:NULL];
}
- (void)removeOverlays {
  for (UIView *view in self.overlays) [view removeFromSuperview];
  [self.overlays removeAllObjects];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if (!message.frameInfo.isMainFrame || message.webView != self.web ||
      ![message.frameInfo.securityOrigin.host isEqualToString:@"localhost"] ||
      ![message.body isKindOfClass:NSDictionary.class]) return;
  if (@available(iOS 26.0, *)) {
    NSDictionary *body = message.body;
    if ([body[@"haptic"] isKindOfClass:NSString.class]) { [self playHaptic:body[@"haptic"]]; return; }
    if ([body[@"watchPlaybackVolume"] isEqual:@YES]) {
      if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive && self.window.isKeyWindow) {
        NSError *error=nil;
        if (![self.audioSession setActive:YES error:&error])
          NSLog(@"HGNativeChrome: audio session activation: %@", error.localizedDescription);
      }
      return;
    }
    if ([body[@"requestOrientation"] isKindOfClass:NSNumber.class] &&
        [body[@"requestId"] isKindOfClass:NSString.class] && [[NSUUID alloc] initWithUUIDString:body[@"requestId"]]) {
      UIViewController *root = self.window.rootViewController;
      if (root) HGRequestPlaybackRotation(root, self.web, body[@"requestId"], [body[@"requestOrientation"] boolValue]);
      else HGOrientationReply(self.web, body[@"requestId"], NO);
      return;
    }
    NSArray *items = body[@"items"];
    if (![items isKindOfClass:NSArray.class] || items.count > 8 || !self.window || !self.web) return;
    CGFloat width = [body[@"width"] doubleValue];
    CGFloat height = [body[@"height"] doubleValue];
    if (width < 1 || height < 1) return;
    CGFloat sx = CGRectGetWidth(self.web.bounds) / width;
    CGFloat sy = CGRectGetHeight(self.web.bounds) / height;
    BOOL light = [body[@"light"] boolValue];
    UIViewController *root = self.window.rootViewController;
    HGSyncWebHinge(self.web, root);
    if(body[@"statusLayoutReady"]){self.lastStatusClearance=nil;}
    [self publishDuoStatusClearance];
    BOOL hideStatus = [body[@"hideStatus"] boolValue];
    if ([objc_getAssociatedObject(root, &HGCleanStatusKey) boolValue] != hideStatus) {
      objc_setAssociatedObject(root, &HGCleanStatusKey, @(hideStatus), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [root setNeedsStatusBarAppearanceUpdate];
    }
    [self removeOverlays];
    NSMutableArray *rendered = [NSMutableArray array];
    NSSet *known = [NSSet setWithArray:@[@"resume", @"toggle", @"add", @"fullscreen"]];
    for (NSDictionary *item in items) {
      NSString *key = item[@"id"];
      NSArray *coords = item[@"frame"], *buttons = item[@"buttons"];
      if (![known containsObject:key] || coords.count != 4 || !buttons.count || buttons.count > 4) continue;
      CGRect r = CGRectMake([coords[0] doubleValue] * sx, [coords[1] doubleValue] * sy,
                            [coords[2] doubleValue] * sx, [coords[3] doubleValue] * sy);
      if (CGRectIsEmpty(r) || !CGRectContainsRect(CGRectInset(self.web.bounds, -2, -2), r)) continue;
      CGRect frame = [self.web convertRect:r toView:self.window];
      UIGlassEffect *effect = [UIGlassEffect effectWithStyle:UIGlassEffectStyleRegular];
      effect.interactive = YES;
      UIVisualEffectView *glass = [[UIVisualEffectView alloc] initWithEffect:effect];
      glass.frame = frame;
      glass.overrideUserInterfaceStyle = light ? UIUserInterfaceStyleLight : UIUserInterfaceStyleDark;
      glass.cornerConfiguration = [UICornerConfiguration capsuleConfiguration];
      UIStackView *stack = [[UIStackView alloc] init];
      stack.axis = UILayoutConstraintAxisHorizontal;
      stack.distribution = UIStackViewDistributionFillEqually;
      stack.spacing = 2;
      stack.frame = CGRectInset(glass.bounds, 2, 2);
      stack.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
      [glass.contentView addSubview:stack];
      UIColor *foreground = light ? UIColor.labelColor : UIColor.whiteColor;
      [buttons enumerateObjectsUsingBlock:^(NSDictionary *entry, NSUInteger idx, BOOL *stop) {
        UIButtonConfiguration *configuration = [UIButtonConfiguration plainButtonConfiguration];
        NSString *title = entry[@"title"];
        configuration.title = title.length ? title : nil;
        if (!title.length) {
          configuration.image = [UIImage systemImageNamed:entry[@"symbol"]
            withConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:20 weight:UIImageSymbolWeightSemibold]];
          configuration.imagePlacement = NSDirectionalRectEdgeTop;
          configuration.imagePadding = 1;
        }
        configuration.baseForegroundColor = foreground;
        configuration.contentInsets = NSDirectionalEdgeInsetsMake(1, 1, 1, 1);
        UIButton *button = [UIButton buttonWithConfiguration:configuration primaryAction:nil];
        button.accessibilityLabel = entry[@"label"];
        button.enabled = ![entry[@"disabled"] boolValue];
        if ([entry[@"selected"] boolValue]) {
          button.accessibilityTraits |= UIAccessibilityTraitSelected;
          button.backgroundColor = [foreground colorWithAlphaComponent:.13];
          button.cornerConfiguration = [UICornerConfiguration capsuleConfiguration];
        }
        __weak WKWebView *web = self.web;
        [button addAction:[UIAction actionWithHandler:^(__unused UIAction *action) {
          [web evaluateJavaScript:[NSString stringWithFormat:@"window.hgGlassTap?.('%@',%lu)", key, (unsigned long)idx] completionHandler:nil];
        }] forControlEvents:UIControlEventTouchUpInside];
        [stack addArrangedSubview:button];
      }];
      [self.window addSubview:glass];
      [self.overlays addObject:glass];
      [rendered addObject:key];
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:rendered options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    [self.web evaluateJavaScript:[NSString stringWithFormat:@"window.hgGlassShow?.(%@)", json] completionHandler:nil];
    static NSArray *previous;
    if (![previous isEqualToArray:rendered]) {
      NSLog(@"HGNativeChrome: active native controls: %@", rendered);
      previous = [rendered copy];
    }
  }
}
@end

static void HGAttachToWindow(UIWindow *window, NSInteger retries) {
  if (!window || window.hidden || !window.rootViewController) return;
  UIViewController *root = window.rootViewController;
  HGConfigureSystemChrome(root);
  WKWebView *web = HGFindWebView(root.view);
  if (!web) {
    if (retries > 0) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 200 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      HGAttachToWindow(window, retries - 1);
    });
    return;
  }
  static char transfers;
  if (!objc_getAssociatedObject(web, &transfers)) {
    objc_setAssociatedObject(web, &transfers, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    HGInstallMigrationCamera(web);
    HGInstallCachedPhotoExport(web);
  }
  if (@available(iOS 26.0, *)) {
    static char attachment;
    if (objc_getAssociatedObject(web, &attachment)) return;
    HGNativeChrome *chrome = [HGNativeChrome new];
    chrome.web = web;
    chrome.window = window;
    chrome.overlays = [NSMutableArray array];
    [chrome watchSystemVolume];
    objc_setAssociatedObject(web, &attachment, chrome, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [web.configuration.userContentController addScriptMessageHandler:chrome name:@"hghubNativeGlass"];
    if (@available(iOS 27.1, *)) {
      __weak UIViewController *weakRoot = root;
      __weak WKWebView *weakWeb = web;
      UIHingeInteraction *hinge = [[UIHingeInteraction alloc] initWithUpdateHandler:^(__unused UIHingeInteraction *interaction, UIHingeInteractionUpdate *update) {
        UIViewController *controller = weakRoot;
        if (!controller) return;
        UIHingeStatus status = update.hinge ? update.hinge.status : UIHingeStatusUnknown;
        NSInteger previous = [objc_getAssociatedObject(controller, &HGHingePresentKey) integerValue];
        if (previous == status) return;
        objc_setAssociatedObject(controller, &HGHingePresentKey, @(status), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        HGSyncWebHinge(weakWeb, controller);
        UIInterfaceOrientationMask mask = HGSupportedOrientations(controller, NULL);
        NSLog(@"HGNativeChrome: hinge status %ld, rotation mask %lu", (long)status, (unsigned long)mask);
        [controller setNeedsUpdateOfPrefersInterfaceOrientationLocked];
        if (HGUsesInnerScreen(controller)) {
          // A prior outer-screen geometry request may still constrain the scene after unfolding.
          objc_setAssociatedObject(controller, &HGLandscapeOverrideKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
          HGRequestGeometry(controller, mask, ^(NSError *error) {
            NSLog(@"HGNativeChrome: inner-screen geometry request: %@", error.localizedDescription);
          });
        } else if (![objc_getAssociatedObject(controller, &HGLandscapeOverrideKey) boolValue]) {
          HGRequestGeometry(controller, mask, ^(NSError *error) {
            NSLog(@"HGNativeChrome: posture geometry request: %@", error.localizedDescription);
          });
        }

      }];
      [root.view addInteraction:hinge];
      [chrome startTrackingDuoStatus];
    }

    [web evaluateJavaScript:@"window.dispatchEvent(new Event('hghub-native-glass-ready'))" completionHandler:nil];
  }
}
void HGInstallNativeChrome(void) {
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  [center addObserverForName:UIWindowDidBecomeKeyNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
    dispatch_async(dispatch_get_main_queue(), ^{ HGAttachToWindow(note.object, 30); });
  }];
}
