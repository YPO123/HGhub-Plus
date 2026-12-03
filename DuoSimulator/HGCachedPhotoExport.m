#import <AVFoundation/AVFoundation.h>
#import <Photos/Photos.h>
#import <WebKit/WebKit.h>
#import <UIKit/UIKit.h>

extern int HGHlsRemux(const char *playlist, const char *output);
extern int HGHlsRemuxPreview(const char *playlist,const char *output);

static NSURL *HGCachedManifest(id raw, id ticket) {
  if (![raw isKindOfClass:NSString.class] || ![ticket isKindOfClass:NSString.class] ||
      ![[NSUUID alloc] initWithUUIDString:ticket] || [raw length]>768) return nil;
  NSURL *path=[NSURL fileURLWithPath:raw];
  NSURL *root=[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
  NSURL *expected=[[[root URLByAppendingPathComponent:@"HGhubHLS" isDirectory:YES]
      URLByAppendingPathComponent:[ticket lowercaseString] isDirectory:YES] URLByAppendingPathComponent:@"0.m3u8"];
  return [[path URLByResolvingSymlinksInPath].path isEqualToString:[expected URLByResolvingSymlinksInPath].path]
      && [[NSFileManager defaultManager] isReadableFileAtPath:expected.path] ? expected : nil;
}

static NSString *const HGPhotoHandler = @"hghubCachedPhoto";
static const int64_t HGPhotoSizeLimit = 200LL * 1024 * 1024;

// The media host creates a random session for the cached file. No arbitrary
// file path or remote URL is accepted by the Photos bridge.
static NSURL *HGCachedSource(id rawURL, id rawSession) {
  if (![rawURL isKindOfClass:NSString.class] || ![rawSession isKindOfClass:NSString.class] ||
      [rawURL length] > 256 || ![[NSUUID alloc] initWithUUIDString:rawSession]) return nil;
  NSURLComponents *c = [NSURLComponents componentsWithString:rawURL];
  NSString *path = [NSString stringWithFormat:@"/hpp/%@/0", rawSession];
  if (![c.scheme isEqualToString:@"http"] || ![c.host isEqualToString:@"127.0.0.1"] ||
      c.port.integerValue < 1 || c.port.integerValue > 65535 || c.user || c.password ||
      c.fragment || ![c.percentEncodedPath isEqualToString:path] ||
      ![c.percentEncodedQuery isEqualToString:@"v=0"]) return nil;
  return c.URL;
}

@interface HGCachedPhotoExport : NSObject <WKScriptMessageHandler, NSURLSessionDownloadDelegate>
@property(nonatomic,weak) WKWebView *web;
@property(nonatomic,copy) NSString *requestID;
@property(nonatomic,strong) NSURLSession *session;
@property(nonatomic,strong) NSURL *temporaryFile;
@property(nonatomic,copy) NSString *downloadError;
@end

@implementation HGCachedPhotoExport
- (void)reply:(NSString *)requestID success:(BOOL)success message:(NSString *)message {
  [self.web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('hghub-cached-photo-result',{detail: result}));"
      arguments:@{@"result":@{@"requestId":requestID,@"ok":@(success),@"message":message}}
      inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)finish:(BOOL)success message:(NSString *)message {
  NSString *requestID=self.requestID;
  if (!requestID) return;
  self.requestID=nil;
  [self.session finishTasksAndInvalidate];
  self.session=nil;
  if (self.temporaryFile) [[NSFileManager defaultManager] removeItemAtURL:self.temporaryFile error:nil];
  self.temporaryFile=nil;
  self.downloadError=nil;
  [self reply:requestID success:success message:message];
}

// Preview only an existing loopback cache session; never touch Photos or retain the video.
- (void)posterFromURL:(NSURL *)url request:(NSString *)requestID temporary:(BOOL)temporary {
  if (!url || ![AVAssetImageGenerator instancesRespondToSelector:@selector(generateCGImageAsynchronouslyForTime:completionHandler:)]) {
    if(temporary&&url)[NSFileManager.defaultManager removeItemAtURL:url error:nil];
    [self.web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('hghub-cached-still-result',{detail: result}));"
        arguments:@{@"result":@{@"requestId":requestID,@"jpeg":@""}}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    return;
  }
  AVURLAsset *asset=[AVURLAsset URLAssetWithURL:url options:nil];
  AVAssetImageGenerator *generator=[AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
  generator.appliesPreferredTrackTransform=YES;
  generator.maximumSize=CGSizeMake(240,240);
  generator.requestedTimeToleranceAfter=CMTimeMakeWithSeconds(1.5,600);
  __block BOOL delivered=NO;
  void (^finish)(NSString *)=^(NSString *value){
    dispatch_async(dispatch_get_main_queue(), ^{
      if(delivered)return;
      delivered=YES;
      [generator cancelAllCGImageGeneration];
      if(temporary)[NSFileManager.defaultManager removeItemAtURL:url error:nil];
      [self.web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('hghub-cached-still-result',{detail: result}));"
          arguments:@{@"result":@{@"requestId":requestID,@"jpeg":value ?: @""}}
          inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    });
  };
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC),dispatch_get_main_queue(),^{finish(nil);});
  [generator generateCGImageAsynchronouslyForTime:CMTimeMakeWithSeconds(.35,600)
      completionHandler:^(CGImageRef image, __unused CMTime actualTime, __unused NSError *error){
        NSData *data=image ? UIImageJPEGRepresentation([UIImage imageWithCGImage:image],.75) : nil;
        finish([data base64EncodedStringWithOptions:0]);
      }];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if (message.webView!=self.web || !message.frameInfo.isMainFrame ||
      ![message.frameInfo.securityOrigin.host isEqualToString:@"localhost"] ||
      ![self.web.URL.host isEqualToString:@"localhost"] || ![message.body isKindOfClass:NSDictionary.class]) return;
  NSDictionary *body=message.body;
  NSString *requestID=body[@"requestId"];
  if (![requestID isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:requestID]) return;
  NSURL *url=HGCachedSource(body[@"url"],body[@"sessionId"]);
  NSURL *manifest=HGCachedManifest(body[@"manifest"],body[@"ticket"]);
  if ([body[@"operation"] isEqual:@"poster"]) {
    if(!manifest){[self posterFromURL:url request:requestID temporary:NO];return;}
    NSURL *temporary=[[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES] URLByAppendingPathComponent:[NSString stringWithFormat:@"HGhub-poster-%@.mp4",NSUUID.UUID.UUIDString]];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0), ^{
      int status=HGHlsRemuxPreview(manifest.fileSystemRepresentation,temporary.fileSystemRepresentation);
      dispatch_async(dispatch_get_main_queue(), ^{
        if(status<0)[NSFileManager.defaultManager removeItemAtURL:temporary error:nil];
        [self posterFromURL:status<0?nil:temporary request:requestID temporary:status>=0];
      });
    });
    return;
  }
  if (!url && !manifest) { [self reply:requestID success:NO message:@"无效的本机缓存地址。"]; return; }
  if (self.requestID) { [self reply:requestID success:NO message:@"正在保存另一个视频，请稍后再试。"]; return; }
  self.requestID=requestID;
  [PHPhotoLibrary requestAuthorizationForAccessLevel:PHAccessLevelAddOnly handler:^(PHAuthorizationStatus status) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (status!=PHAuthorizationStatusAuthorized && status!=PHAuthorizationStatusLimited) {
        [self finish:NO message:@"没有相册写入权限，请在 iPhone 设置中允许 HGhub+ 添加照片。"]; return;
      }
      if (manifest) { [self convertManifest:manifest]; return; }
      NSURLSessionConfiguration *configuration=NSURLSessionConfiguration.ephemeralSessionConfiguration;
      configuration.timeoutIntervalForRequest=30;
      configuration.timeoutIntervalForResource=60;
      configuration.HTTPShouldSetCookies=NO;
      configuration.URLCredentialStorage=nil;
      configuration.connectionProxyDictionary=@{};
      self.session=[NSURLSession sessionWithConfiguration:configuration delegate:self delegateQueue:NSOperationQueue.mainQueue];
      [[self.session downloadTaskWithURL:url] resume];
    });
  }];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
  willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
  completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil);
}

- (void)URLSession:(NSURLSession *)session downloadTask:(NSURLSessionDownloadTask *)task
  didWriteData:(int64_t)bytesWritten totalBytesWritten:(int64_t)totalBytesWritten
  totalBytesExpectedToWrite:(int64_t)totalBytesExpectedToWrite {
  if (totalBytesExpectedToWrite>HGPhotoSizeLimit || totalBytesWritten>HGPhotoSizeLimit) {
    self.downloadError=@"这个视频超过了本机相册导出大小限制。";
    [task cancel];
  }
}

- (void)URLSession:(NSURLSession *)session downloadTask:(NSURLSessionDownloadTask *)task didFinishDownloadingToURL:(NSURL *)location {
  NSHTTPURLResponse *response=(NSHTTPURLResponse *)task.response;
  if (![response isKindOfClass:NSHTTPURLResponse.class] || response.statusCode!=200) {
    self.downloadError=@"无法读取本机视频缓存，可能已经删除。"; return;
  }
  NSString *mime=response.MIMEType.lowercaseString;
  BOOL mov=[mime isEqualToString:@"video/quicktime"];
  if (!mov && ![mime isEqualToString:@"video/mp4"] && ![mime isEqualToString:@"application/mp4"]) {
    self.downloadError=@"这个缓存不是可存入相册的 MP4 或 MOV。"; return;
  }
  NSNumber *actualSize=nil;
  [location getResourceValue:&actualSize forKey:NSURLFileSizeKey error:nil];
  if (actualSize.longLongValue<12 || actualSize.longLongValue>HGPhotoSizeLimit ||
      (response.expectedContentLength>0 && actualSize.longLongValue!=response.expectedContentLength)) {
    self.downloadError=@"本机视频缓存不完整。"; return;
  }
  NSString *name=[NSString stringWithFormat:@"HGhub-export-%@.%@",NSUUID.UUID.UUIDString,mov?@"mov":@"mp4"];
  NSURL *destination=[[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES] URLByAppendingPathComponent:name];
  if (![[NSFileManager defaultManager] moveItemAtURL:location toURL:destination error:nil]) {
    self.downloadError=@"无法创建相册导出文件，检查设备剩余空间后重试。";return;
  }
  self.temporaryFile=destination;
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  if (self.downloadError || error || !self.temporaryFile) {
    [self finish:NO message:self.downloadError ?: @"读取本机视频失败，请重试。"];return;
  }
  [self saveVideoFile:self.temporaryFile];
}

- (void)convertManifest:(NSURL *)manifest {
  NSString *name=[NSString stringWithFormat:@"HGhub-export-%@.mp4",NSUUID.UUID.UUIDString];
  NSURL *output=[[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES] URLByAppendingPathComponent:name];
  self.temporaryFile=output;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
    int rc=HGHlsRemux(manifest.fileSystemRepresentation,output.fileSystemRepresentation);
    dispatch_async(dispatch_get_main_queue(), ^{
      if (rc<0) { [self finish:NO message:@"无法将这组 HLS 分段合成为相册视频，编码可能不受支持。"];return;}
      NSNumber *size=nil;[output getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
      if(size.longLongValue<12 || size.longLongValue>HGPhotoSizeLimit) {
        [self finish:NO message:@"转换文件不完整或超过相册导出大小限制。"];return;
      }
      [self saveVideoFile:output];
    });
  });
}

- (void)saveVideoFile:(NSURL *)file {
  [PHPhotoLibrary.sharedPhotoLibrary performChanges:^{
    PHAssetCreationRequest *request=[PHAssetCreationRequest creationRequestForAsset];
    [request addResourceWithType:PHAssetResourceTypeVideo fileURL:file options:nil];
  } completionHandler:^(BOOL success, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finish:success message:success?@"已存到相册。":@"相册未能导入这个视频，格式或编码可能不受支持。"];
    });
  }];
}
@end

void HGInstallCachedPhotoExport(WKWebView *web) {
  HGCachedPhotoExport *bridge=[HGCachedPhotoExport new];
  bridge.web=web;
  [web.configuration.userContentController addScriptMessageHandler:bridge name:HGPhotoHandler];
}
