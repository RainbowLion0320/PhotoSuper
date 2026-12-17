// MIT. Thin in-memory interface to Little CMS. No file, network, clock,
// environment, filesystem preload or operating-system APIs are required.
#include "lcms2.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char error_text[256];
static void catch_error(cmsContext context, cmsUInt32Number code, const char *text) {
    (void)context;
    (void)code;
    if (!text) return;
    strncpy(error_text, text, sizeof(error_text) - 1);
    error_text[sizeof(error_text) - 1] = 0;
}

const char *last_error(void) {
    return error_text;
}

static int linearize(cmsHPROFILE profile) {
    int gray = cmsGetColorSpace(profile) == cmsSigGrayData;
    if ((gray && !cmsIsTag(profile, cmsSigGrayTRCTag)) ||
        (!gray && (!cmsIsMatrixShaper(profile) || cmsGetColorSpace(profile) != cmsSigRgbData)) ||
        cmsIsTag(profile, cmsSigAToB0Tag) || cmsIsTag(profile, cmsSigBToA0Tag)) return 0;
    cmsToneCurve *linear = cmsBuildGamma(NULL, 1.0);
    if (!linear) return 0;
    int ok = gray ? cmsWriteTag(profile, cmsSigGrayTRCTag, linear) :
             cmsWriteTag(profile, cmsSigRedTRCTag, linear) &&
             cmsWriteTag(profile, cmsSigGreenTRCTag, linear) &&
             cmsWriteTag(profile, cmsSigBlueTRCTag, linear);
    cmsFreeToneCurve(linear);
    return ok;
}

cmsHPROFILE open_profile(const void *bytes, uint32_t length, int linear) {
    error_text[0] = 0;
    cmsSetLogErrorHandler(catch_error);
    cmsHPROFILE profile = cmsOpenProfileFromMem(bytes, length);
    if (profile && linear && !linearize(profile)) {
        cmsCloseProfile(profile);
        return NULL;
    }
    return profile;
}

// Embed only formats used by the editor. The host verifies the color
// space, buffer lengths and channel count before each transform.
static uint32_t format(cmsHPROFILE p, int bytes, int alpha) {
    uint32_t f = cmsFormatterForColorspaceOfProfile(p, bytes, bytes == 4);
    if (!f || T_CHANNELS(f) == 0 || T_CHANNELS(f) > 4) return 0;
    return f | (alpha ? EXTRA_SH(1) : 0);
}

cmsHTRANSFORM make_transform(cmsHPROFILE src, cmsHPROFILE dst, cmsHPROFILE proof,
                             int bytes, int alpha, int intent, int paper, int black, int gamut) {
    error_text[0] = 0;
    uint32_t in_format = format(src, bytes, alpha);
    uint32_t out_format = format(dst, bytes, alpha);
    uint32_t flags = (black ? cmsFLAGS_BLACKPOINTCOMPENSATION : 0) |
                     (alpha ? cmsFLAGS_COPY_ALPHA : 0);
    if (!in_format || !out_format) return NULL;
    if (bytes == 4) flags |= cmsFLAGS_NOOPTIMIZE;
    if (!proof) return cmsCreateTransform(src, in_format, dst, out_format, intent, flags);
    flags |= cmsFLAGS_SOFTPROOFING;
    if (gamut) {
        flags |= cmsFLAGS_GAMUTCHECK | cmsFLAGS_NOCACHE;
    }
    return cmsCreateProofingTransform(src, in_format, dst, out_format, proof, intent,
        paper ? INTENT_ABSOLUTE_COLORIMETRIC : INTENT_RELATIVE_COLORIMETRIC, flags);
}

// Two different markers distinguish a genuine color from a gamut alarm.
void mark_gamut(int alternate) {
    cmsUInt16Number mark[cmsMAXCHANNELS] = {0, 65535, 65535};
    if (alternate) { mark[0] = 65535; mark[1] = 0; }
    cmsSetAlarmCodes(mark);
}

// A device link is already a complete pipeline. An abstract profile
// operates in the profile connection space between two working profiles.
cmsHTRANSFORM make_lookup(cmsHPROFILE source, cmsHPROFILE effect, cmsHPROFILE destination,
                          int bytes, int alpha, int intent) {
    error_text[0] = 0;
    if (!source && !destination && effect && bytes == 4 && !alpha) {
        if (cmsGetDeviceClass(effect) == cmsSigLinkClass && cmsGetColorSpace(effect) == cmsSigLabData &&
            cmsGetPCS(effect) == cmsSigLabData)
            return cmsCreateTransform(effect, TYPE_Lab_FLT, NULL, TYPE_Lab_FLT, intent, cmsFLAGS_NOOPTIMIZE);
        if (cmsGetDeviceClass(effect) != cmsSigAbstractClass) return NULL;
        cmsHPROFILE lab = cmsCreateLab4Profile(NULL);
        if (!lab) return NULL;
        cmsHPROFILE chain[3] = { lab, effect, lab };
        cmsHTRANSFORM t = cmsCreateMultiprofileTransform(chain, 3, TYPE_Lab_FLT, TYPE_Lab_FLT, intent, cmsFLAGS_NOOPTIMIZE);
        cmsCloseProfile(lab);
        return t;
    }
    uint32_t in_format = format(source, bytes, alpha);
    uint32_t out_format = format(destination, bytes, alpha);
    if (!effect || !in_format || !out_format) return NULL;
    uint32_t flags = cmsFLAGS_NOOPTIMIZE | (alpha ? cmsFLAGS_COPY_ALPHA : 0);
    if (cmsGetDeviceClass(effect) == cmsSigLinkClass) {
        if (cmsGetColorSpace(effect) != cmsGetColorSpace(source) ||
            cmsGetPCS(effect) != cmsGetColorSpace(destination)) return NULL;
        return cmsCreateTransform(effect, in_format, NULL, out_format, intent, flags);
    }
    if (cmsGetDeviceClass(effect) != cmsSigAbstractClass) return NULL;
    cmsHPROFILE chain[3] = { source, effect, destination };
    return cmsCreateMultiprofileTransform(chain, 3, in_format, out_format, intent, flags);
}
