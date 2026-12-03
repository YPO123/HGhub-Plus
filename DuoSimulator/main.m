#import <UIKit/UIKit.h>
extern void start_app(void);
extern void HGInstallNativeChrome(void);

int main(void) {
  @autoreleasepool {
    HGInstallNativeChrome();
    start_app();
  }
  return 0;
}
