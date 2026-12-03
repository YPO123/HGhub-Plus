#include <libavformat/avformat.h>
#include <libavutil/avutil.h>
#include <stdint.h>

static int supported_track(AVCodecParameters *p) {
  if (p->codec_type == AVMEDIA_TYPE_VIDEO) return p->codec_id == AV_CODEC_ID_H264 || p->codec_id == AV_CODEC_ID_HEVC;
  if (p->codec_type == AVMEDIA_TYPE_AUDIO) return p->codec_id == AV_CODEC_ID_AAC || p->codec_id == AV_CODEC_ID_AC3 || p->codec_id == AV_CODEC_ID_EAC3;
  return 0;
}

// Remux a validated, local-only VOD playlist. Crypto can only read local files.
static int remux(const char *playlist, const char *path, int max_video_packets) {
  AVFormatContext *input = NULL, *output = NULL;
  AVDictionary *options = NULL, *mux_options = NULL;
  AVPacket *pkt = NULL;
  int ret, video = -1, audio = -1, packets = 0;
  av_dict_set(&options, "protocol_whitelist", "file,crypto", 0);
  av_dict_set(&options, "format_whitelist", "hls,mpegts,mov,aac", 0);
  av_dict_set(&options, "allowed_extensions", "m3u8,ts,mp4,aac,vtt,key", 0);
  ret = avformat_open_input(&input, playlist, av_find_input_format("hls"), &options);
  if (ret < 0) goto done;
  ret = avformat_find_stream_info(input, NULL);
  if (ret < 0) goto done;
  video = av_find_best_stream(input, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
  if (video < 0 || !supported_track(input->streams[video]->codecpar)) { ret = AVERROR_INVALIDDATA; goto done; }
  audio = max_video_packets ? -1 : av_find_best_stream(input, AVMEDIA_TYPE_AUDIO, -1, video, NULL, 0);
  if (audio >= 0 && !supported_track(input->streams[audio]->codecpar)) { ret = AVERROR_INVALIDDATA; goto done; }
  ret = avformat_alloc_output_context2(&output, NULL, "mp4", path);
  if (ret < 0 || !output) goto done;
  const int tracks[] = {video, audio};
  for (int j = 0; j < 2 && tracks[j] >= 0; j++) {
    AVStream *source = input->streams[tracks[j]];
    AVStream *dest = avformat_new_stream(output, NULL);
    if (!dest) { ret = AVERROR(ENOMEM); goto done; }
    ret = avcodec_parameters_copy(dest->codecpar, source->codecpar);
    if (ret < 0) goto done;
    dest->codecpar->codec_tag = dest->codecpar->codec_id == AV_CODEC_ID_HEVC ? MKTAG('h','v','c','1') : 0;
    dest->time_base = source->time_base;
    dest->avg_frame_rate = source->avg_frame_rate;
  }
  ret = avio_open(&output->pb, path, AVIO_FLAG_WRITE);
  if (ret < 0) goto done;
  av_dict_set(&mux_options, "movflags", "+faststart", 0);
  ret = avformat_write_header(output, &mux_options);
  if (ret < 0) goto done;
  pkt = av_packet_alloc();
  if (!pkt) { ret = AVERROR(ENOMEM); goto done; }
  while ((ret = av_read_frame(input, pkt)) >= 0) {
    const int at = pkt->stream_index == video ? 0 : (pkt->stream_index == audio ? 1 : -1);
    if (at < 0) { av_packet_unref(pkt); continue; }
    AVStream *source = input->streams[pkt->stream_index], *dest = output->streams[at];
    av_packet_rescale_ts(pkt, source->time_base, dest->time_base);
    pkt->stream_index = at;
    pkt->pos = -1;
    ret = av_interleaved_write_frame(output, pkt);
    if (ret < 0) goto done;
    if (at == 0 && ++packets == max_video_packets) { ret = AVERROR_EOF; break; }
  }
  if (ret == AVERROR_EOF && packets) ret = av_write_trailer(output);
  else if (ret == AVERROR_EOF) ret = AVERROR_INVALIDDATA;
done:
  av_packet_free(&pkt);
  av_dict_free(&options); av_dict_free(&mux_options);
  avformat_close_input(&input);
  if (output) {
    if (output->pb) avio_closep(&output->pb);
    avformat_free_context(output);
  }
  return ret;
}

int HGHlsRemux(const char *playlist, const char *path) { return remux(playlist,path,0); }
// Thumbnail-only scratch clip: do not copy an entire cached episode.
int HGHlsRemuxPreview(const char *playlist,const char *path) { return remux(playlist,path,48); }
