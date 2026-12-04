import type { JSX } from 'react'
import { OverlayApp } from './overlay/OverlayApp'
import { PinApp } from './pin/PinApp'
import { OcrApp } from './ocr/OcrApp'
import { RecorderControlApp } from './recorder/RecorderControlApp'
import { RecordPreviewApp } from './recorder/RecordPreviewApp'
import { OnboardingApp } from './onboarding/OnboardingApp'
import { SettingsApp } from './settings/SettingsApp'
import { FeedbackApp } from './feedback/FeedbackApp'
import { WhatsNewApp } from './whats-new/WhatsNewApp'
import { PurchaseApp } from './purchase/PurchaseApp'
import { ShareApp } from './share/ShareApp'
import { ClipboardApp } from './clipboard/ClipboardApp'

function currentRoute(): string {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'settings'
}

export default function App(): JSX.Element {
  const route = currentRoute()
  if (route === 'overlay') return <OverlayApp />
  if (route === 'pin') return <PinApp />
  if (route === 'ocr') return <OcrApp />
  if (route === 'recorder-control') return <RecorderControlApp />
  if (route === 'record-preview') return <RecordPreviewApp />
  if (route === 'onboarding') return <OnboardingApp />
  if (route === 'feedback') return <FeedbackApp />
  if (route === 'whats-new') return <WhatsNewApp />
  if (route === 'purchase') return <PurchaseApp />
  if (route === 'share') return <ShareApp />
  if (route === 'clipboard') return <ClipboardApp />
  return <SettingsApp />
}
