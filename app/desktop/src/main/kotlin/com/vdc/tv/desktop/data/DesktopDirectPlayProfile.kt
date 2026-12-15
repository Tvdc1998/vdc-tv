package com.vdc.tv.desktop.data

import org.jellyfin.sdk.model.api.DeviceProfile
import org.jellyfin.sdk.model.api.DirectPlayProfile
import org.jellyfin.sdk.model.api.DlnaProfileType
import org.jellyfin.sdk.model.api.SubtitleDeliveryMethod
import org.jellyfin.sdk.model.api.SubtitleProfile

/**
 * Device profile that tells Jellyfin what the desktop player can play.
 *
 * The desktop player is MPV (through libmpv). MPV plays almost every file it gets, so this profile
 * says the app supports the common containers (MKV, MP4, AVI, TS, …), video codecs
 * (H.264, HEVC, AV1, VP9, …), audio codecs (AAC, AC3, EAC3, DTS, TrueHD, FLAC, …) and subtitles.
 *
 * This matters: with an empty `directPlayProfiles` list the server thinks the app can play
 * nothing, so it transcodes or refuses playback. That made some series fail to start or lose
 * their audio track.
 */
object DesktopDirectPlayProfile {
    private const val MAX_BITRATE = 1_000_000_000

    fun build(): DeviceProfile = DeviceProfile(
        name = "VdC TV Desktop (MPV direct play)",
        maxStaticBitrate = MAX_BITRATE,
        maxStreamingBitrate = MAX_BITRATE,
        directPlayProfiles = listOf(
            DirectPlayProfile(
                container = "mkv,mp4,m4v,avi,divx,ts,m2ts,mts,webm,wmv,mov,flv,mpg,mpeg,ogv,ogm,3gp,vob,iso",
                videoCodec = "h264,hevc,h265,mpeg4,mpeg2video,mpeg1video,vp8,vp9,av1,vc1,msmpeg4v3,msmpeg4v2,mjpeg,prores,theora",
                audioCodec = "aac,ac3,eac3,dts,truehd,flac,mp3,mp2,opus,vorbis,pcm_s16le,pcm_s24le,pcm_s32le,pcm_bluray,pcm_dvd,alac,wma,wmav2,mlp",
                type = DlnaProfileType.VIDEO,
            ),
            DirectPlayProfile(
                container = "mp3,flac,aac,m4a,ogg,opus,wav,wma,mka",
                audioCodec = "mp3,aac,flac,vorbis,opus,pcm_s16le,pcm_s24le,alac,wma,wmav2",
                type = DlnaProfileType.AUDIO,
            ),
        ),
        subtitleProfiles = listOf(
            SubtitleProfile(format = "srt", method = SubtitleDeliveryMethod.EXTERNAL),
            SubtitleProfile(format = "ass", method = SubtitleDeliveryMethod.EXTERNAL),
            SubtitleProfile(format = "ssa", method = SubtitleDeliveryMethod.EXTERNAL),
            SubtitleProfile(format = "vtt", method = SubtitleDeliveryMethod.EXTERNAL),
            SubtitleProfile(format = "sub", method = SubtitleDeliveryMethod.EXTERNAL),
            SubtitleProfile(format = "pgssub", method = SubtitleDeliveryMethod.EMBED),
            SubtitleProfile(format = "dvdsub", method = SubtitleDeliveryMethod.EMBED),
            SubtitleProfile(format = "dvbsub", method = SubtitleDeliveryMethod.EMBED),
        ),
        // No transcoding profiles: the server must send the original file.
        transcodingProfiles = emptyList(),
        codecProfiles = emptyList(),
        containerProfiles = emptyList(),
    )
}
