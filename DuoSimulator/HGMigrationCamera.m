#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <CoreImage/CoreImage.h>
#import <AVFoundation/AVFoundation.h>
#import <PhotosUI/PhotosUI.h>
#import <Photos/Photos.h>
#import <Vision/Vision.h>
#import <ImageIO/ImageIO.h>

static BOOL HGValidMigrationText(NSString *text) {
  return [text isKindOfClass:NSString.class] && ((text.length<=850 && [text hasPrefix:@"HGPLUS1."]) || (text.length<=1940 && [text hasPrefix:@"HGPLUS2."]) || (text.length<=2920 && [text hasPrefix:@"HGPLUS3."]));
}

static void HGEmitMigration(WKWebView *web, NSString *name, NSDictionary *detail) {
  if (!web || ![web.URL.host isEqualToString:@"localhost"]) return;
  [web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent(eventType,{detail:data}))"
    arguments:@{@"eventType":name,@"data":detail} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}
@interface HGMigrationScanner : UIViewController<AVCaptureMetadataOutputObjectsDelegate>
@property(nonatomic,weak) WKWebView *web;
@property(nonatomic,strong) AVCaptureSession *capture;
@property(nonatomic,strong) AVCaptureVideoPreviewLayer *preview;
@property(nonatomic,strong) dispatch_queue_t startQueue;
@property(nonatomic,strong) NSMutableSet<NSString *> *seen;
@end
@implementation HGMigrationScanner
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor=UIColor.blackColor;
  self.startQueue=dispatch_queue_create("app.hghub.migration.camera",DISPATCH_QUEUE_SERIAL);
  self.seen=[NSMutableSet set];
  self.navigationItem.title=@"扫描迁移码";
  self.navigationItem.rightBarButtonItem=[[UIBarButtonItem alloc]initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(closeScanner)];
  UILabel *hint=[UILabel new];hint.text=@"对准保存的单张设置备份二维码";
  hint.textColor=UIColor.whiteColor;hint.font=[UIFont preferredFontForTextStyle:UIFontTextStyleSubheadline];
  hint.textAlignment=NSTextAlignmentCenter;hint.numberOfLines=0;
  hint.translatesAutoresizingMaskIntoConstraints=NO;[self.view addSubview:hint];
  [NSLayoutConstraint activateConstraints:@[[hint.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor constant:-24],
    [hint.leadingAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.leadingAnchor constant:20],
    [hint.trailingAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.trailingAnchor constant:-20]]];
  AVCaptureDevice *device=[AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  AVCaptureDeviceInput *input=device ? [AVCaptureDeviceInput deviceInputWithDevice:device error:nil] : nil;
  AVCaptureSession *s=[AVCaptureSession new];AVCaptureMetadataOutput *output=[AVCaptureMetadataOutput new];
  if(!input || ![s canAddInput:input]){hint.text=@"相机不可用。可返回后从图库选择备份截图。";return;}
  [s addInput:input];
  if(![s canAddOutput:output]){hint.text=@"相机无法启动扫码。可返回后从图库导入。";return;}
  [s addOutput:output];
  if(![output.availableMetadataObjectTypes containsObject:AVMetadataObjectTypeQRCode]){hint.text=@"这台设备不支持相机扫码。";return;}
  [output setMetadataObjectsDelegate:self queue:dispatch_get_main_queue()];
  output.metadataObjectTypes=@[AVMetadataObjectTypeQRCode];
  self.capture=s;
  self.preview=[AVCaptureVideoPreviewLayer layerWithSession:s];self.preview.videoGravity=AVLayerVideoGravityResizeAspectFill;
  [self.view.layer insertSublayer:self.preview atIndex:0];
}
- (void)viewDidLayoutSubviews{[super viewDidLayoutSubviews];self.preview.frame=self.view.bounds;}
- (void)viewDidAppear:(BOOL)animated{[super viewDidAppear:animated];AVCaptureSession *s=self.capture;dispatch_async(self.startQueue,^{[s startRunning];});}
- (void)viewWillDisappear:(BOOL)animated{
  [super viewWillDisappear:animated];AVCaptureSession *s=self.capture;dispatch_async(self.startQueue,^{[s stopRunning];});
}
- (void)closeScanner{[self dismissViewControllerAnimated:YES completion:nil];}
- (void)captureOutput:(AVCaptureOutput *)out didOutputMetadataObjects:(NSArray<__kindof AVMetadataObject *> *)objects fromConnection:(AVCaptureConnection *)connection {
  for (AVMetadataObject *object in objects) {
    if(![object isKindOfClass:AVMetadataMachineReadableCodeObject.class])continue;
    NSString *code=((AVMetadataMachineReadableCodeObject *)object).stringValue;
    if(!HGValidMigrationText(code) || self.seen.count>=120 || [self.seen containsObject:code])continue;
    [self.seen addObject:code];
    HGEmitMigration(self.web,@"hghub-migration-frame",@{@"text":code});
  }
}
@end

@interface HGMigrationBridge : NSObject<WKScriptMessageHandler,PHPickerViewControllerDelegate>
@property(nonatomic,weak) WKWebView *web;
@property(nonatomic) NSUInteger scanRequest;
@property(nonatomic,weak) HGMigrationScanner *scanner;
@property(nonatomic,strong) CIContext *ci;
@end
@implementation HGMigrationBridge
- (UIViewController *)migrationPresenter {
  UIViewController *controller=self.web.window.rootViewController;
  while(controller.presentedViewController)controller=controller.presentedViewController;
  return controller.viewIfLoaded.window && !controller.isBeingDismissed && !controller.isBeingPresented ? controller : nil;
}
- (void)emitError:(NSString *)error {
  HGEmitMigration(self.web,@"hghub-migration-frame",@{@"error":error});
}
- (void)userContentController:(WKUserContentController*)controller didReceiveScriptMessage:(WKScriptMessage*)message {
  if(!message.frameInfo.isMainFrame || message.webView!=self.web || ![message.frameInfo.securityOrigin.host isEqualToString:@"localhost"] ||
     ![message.body isKindOfClass:NSDictionary.class])return;
  NSDictionary *body=message.body;
  NSString *action=body[@"action"];
  if(![action isKindOfClass:NSString.class]) return;
  if([action isEqualToString:@"qr"]) {
    NSString *key=body[@"id"], *text=body[@"text"];
    if(![key isKindOfClass:NSString.class] || ![[NSUUID alloc]initWithUUIDString:key] ||
       !HGValidMigrationText(text))return;
    NSData *bytes=[text dataUsingEncoding:NSASCIIStringEncoding];if(!bytes)return;
    CIFilter *filter=[CIFilter filterWithName:@"CIQRCodeGenerator"];
    [filter setValue:bytes forKey:@"inputMessage"];[filter setValue:[text hasPrefix:@"HGPLUS3."]?@"L":@"M" forKey:@"inputCorrectionLevel"];
    CIImage *output=[filter.outputImage imageByApplyingTransform:CGAffineTransformMakeScale(5,5)];if(!output)return;
    CGImageRef image=[self.ci createCGImage:output fromRect:output.extent];if(!image)return;
    NSData *data=UIImagePNGRepresentation([UIImage imageWithCGImage:image]);CGImageRelease(image);if(!data)return;
    NSString *url=[@"data:image/png;base64," stringByAppendingString:[data base64EncodedStringWithOptions:0]];
    HGEmitMigration(self.web,@"hghub-migration-qr",@{@"id":key,@"url":url});
  } else if([action isEqualToString:@"save-qr"]) {
    NSString *png=body[@"png"], *prefix=@"data:image/png;base64,";
    if(![png isKindOfClass:NSString.class]||png.length>800000||![png hasPrefix:prefix])return;
    NSData *data=[[NSData alloc]initWithBase64EncodedString:[png substringFromIndex:prefix.length] options:0];
    if(!data.length||data.length>600000||![UIImage imageWithData:data])return;
    [PHPhotoLibrary.sharedPhotoLibrary performChanges:^{
      PHAssetCreationRequest *asset=[PHAssetCreationRequest creationRequestForAsset];
      PHAssetResourceCreationOptions *options=[PHAssetResourceCreationOptions new];
      options.originalFilename=@"HGhub-Migration.png";
      [asset addResourceWithType:PHAssetResourceTypePhoto data:data options:options];
    } completionHandler:^(BOOL ok,__unused NSError *error){
      dispatch_async(dispatch_get_main_queue(),^{
        HGEmitMigration(self.web,@"hghub-migration-save",ok?@{@"ok":@YES}:@{@"error":@"无法存入相册。请检查照片权限，或截图保存。"});
      });
    }];
  } else if([action isEqualToString:@"backup"]) {
    NSString *text=body[@"text"];
    if(![text isKindOfClass:NSString.class]||text.length>4*1024*1024||(![text hasPrefix:@"HGPLUS-BACKUP1."]&&![text hasPrefix:@"HGPLUS2."]))return;
    UIViewController *presenter=[self migrationPresenter];
    if(!presenter){[self emitError:@"暂时无法保存备份文件，请重试。"];return;}
    NSURL *folder=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString] isDirectory:YES];
    NSFileManager *files=NSFileManager.defaultManager;
    NSError *error=nil;
    if(![files createDirectoryAtURL:folder withIntermediateDirectories:NO attributes:nil error:&error]){[self emitError:@"无法创建备份文件。"];return;}
    NSURL *url=[folder URLByAppendingPathComponent:@"HGhub-Backup.txt"];
    if(![text writeToURL:url atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
      [files removeItemAtURL:folder error:NULL];[self emitError:@"无法写入备份文件。"];return;
    }
    UIActivityViewController *share=[[UIActivityViewController alloc]initWithActivityItems:@[url] applicationActivities:nil];
    share.popoverPresentationController.sourceView=presenter.view;
    share.popoverPresentationController.sourceRect=CGRectMake(CGRectGetMidX(presenter.view.bounds),CGRectGetMidY(presenter.view.bounds),1,1);
    share.completionWithItemsHandler=^(__unused UIActivityType type,__unused BOOL done,__unused NSArray *items,__unused NSError *err){[files removeItemAtURL:folder error:NULL];};
    [presenter presentViewController:share animated:YES completion:nil];
  } else if([action isEqualToString:@"photo"]) {
    UIViewController *root=[self migrationPresenter];
    if(!root){[self emitError:@"暂时无法打开图库，请重试。"];return;}
    PHPickerConfiguration *config=[[PHPickerConfiguration alloc]init];
    config.filter=PHPickerFilter.imagesFilter;
    config.selectionLimit=1;
    PHPickerViewController *picker=[[PHPickerViewController alloc]initWithConfiguration:config];
    picker.delegate=self;
    [root presentViewController:picker animated:YES completion:nil];
  } else if([action isEqualToString:@"scan"]) {
    if (self.scanner) return;
    NSUInteger request=++self.scanRequest;
    void (^show)(BOOL)=^(BOOL allowed){dispatch_async(dispatch_get_main_queue(),^{
      if(request!=self.scanRequest)return;
      if(!allowed){[self emitError:@"相机权限未开启。可在 iPhone 设置 → HGhub+ 里开启，或直接从图库导入。"];return;}
      if(![AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo]){[self emitError:@"这台设备当前没有可用的相机。请从图库导入。"];return;}
      UIViewController *root=[self migrationPresenter];
      if(!root){[self emitError:@"暂时无法打开相机，请重试或从图库导入。"];return;}
      HGMigrationScanner *scanner=[HGMigrationScanner new];scanner.web=self.web;self.scanner=scanner;
      UINavigationController *nav=[[UINavigationController alloc]initWithRootViewController:scanner];
      nav.modalPresentationStyle=UIModalPresentationFullScreen;
      [root presentViewController:nav animated:YES completion:nil];
    });};
    AVAuthorizationStatus status=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
    if(status==AVAuthorizationStatusNotDetermined)[AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:show];
    else show(status==AVAuthorizationStatusAuthorized);
  } else if([action isEqualToString:@"stop"]) {
    self.scanRequest++;
    [self.scanner closeScanner];self.scanner=nil;
  }
}
- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
  [picker dismissViewControllerAnimated:YES completion:nil];
  PHPickerResult *selected=results.firstObject;
  if(!selected)return;
  [selected.itemProvider loadFileRepresentationForTypeIdentifier:@"public.image" completionHandler:^(NSURL *url,NSError *error){
    NSString *match=nil;
    CGImageSourceRef source=url ? CGImageSourceCreateWithURL((__bridge CFURLRef)url,NULL) : NULL;
    if(source){
      NSDictionary *options=@{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:@YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:@2400};
      CGImageRef image=CGImageSourceCreateThumbnailAtIndex(source,0,(__bridge CFDictionaryRef)options);
      if(image){
        VNDetectBarcodesRequest *request=[VNDetectBarcodesRequest new];
        request.symbologies=@[VNBarcodeSymbologyQR];
        VNImageRequestHandler *handler=[[VNImageRequestHandler alloc]initWithCGImage:image options:@{}];
        if([handler performRequests:@[request] error:nil]) for(VNBarcodeObservation *entry in request.results){
          if(HGValidMigrationText(entry.payloadStringValue)){match=entry.payloadStringValue;break;}
        }
        CGImageRelease(image);
      }
      CFRelease(source);
    }
    dispatch_async(dispatch_get_main_queue(),^{
      if(match)HGEmitMigration(self.web,@"hghub-migration-frame",@{@"text":match});
      else HGEmitMigration(self.web,@"hghub-migration-frame",@{@"error":@"这张照片里没找到可读取的 HGhub+ 迁移码。"});
    });
  }];
}
@end
void HGInstallMigrationCamera(WKWebView *web) {
  HGMigrationBridge *bridge=[HGMigrationBridge new];bridge.web=web;bridge.ci=[CIContext contextWithOptions:nil];
  [web.configuration.userContentController addScriptMessageHandler:bridge name:@"hghubMigration"];
}
