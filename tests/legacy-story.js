// Minimal synthetic named-key Txt2. No source documents or bundled fonts.
export function legacyStory() {
  const corpus = (Resource) => ({ Resources: [{ Resource }] })
  const chars = {
      Font: 0,
      FontSize: 12,
      AutoLeading: true,
      AutoKern: 1,
      HorizontalScale: 1,
      VerticalScale: 1,
    },
    para = {
      Justification: 0,
      AutoLeading: 1.2,
      WordSpacing: [0.8, 1, 1.33],
      LetterSpacing: [0, 0, 0],
      GlyphSpacing: [1, 1, 1],
    }
  const fonts = [{ Resource: { StreamTag: '/CoolTypeFont', Identifier: { Name: 'ArialMT', Type: 0 } } }]
  const frames = [],
    objects = []
  const resources = {
    FontSet: { Resources: fonts },
    TextFrameSet: { Resources: frames },
    MojiKumiCodeToClassSet: corpus({ Name: '' }),
    MojiKumiTableSet: corpus({ Name: 'None', Members: { CodeToClass: 0 } }),
    KinsokuSet: corpus({
      Name: 'None',
      Data: { NoStart: '', NoEnd: '', Keep: '', Hanging: '', PredefinedTag: 0 },
    }),
    StyleSheetSet: corpus({ Name: 'Normal', Features: chars }),
    ParagraphSheetSet: corpus({ Name: 'Normal', Features: para }),
  }
  for (const [key, set] of Object.entries(resources))
    if (!['FontSet', 'TextFrameSet'].includes(key)) set.DisplayList = [{ Resource: 0 }]
  const root = {
    DocumentResources: resources,
    DocumentObjects: {
      DocumentSettings: {
        NormalStyleSheet: 0,
        NormalParagraphSheet: 0,
        SuperscriptSize: 0.583,
        SuperscriptPosition: 0.333,
        SubscriptSize: 0.583,
        SubscriptPosition: 0.333,
        SmallCapSize: 0.7,
        UseSmartQuotes: true,
      },
      TextObjects: objects,
      OriginalNormalStyleFeatures: chars,
      OriginalNormalParagraphFeatures: para,
    },
  }
  return { modern: false, localCount: 0, fonts, frames, objects, root }
}
