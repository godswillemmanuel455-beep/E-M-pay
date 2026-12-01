import { TextToSpeech } from '@capacitor-community/text-to-speech';

export type VoicePersona = 'child' | 'female' | 'male';

export async function speakPaymentReceived(amount?: number, voicePersona: VoicePersona = 'female'): Promise<void> {
  let text = 'Payment received in FastDL.';
  if (typeof amount === 'number' && amount > 0) {
    const formatted = amount.toLocaleString('en-NG', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    text = `Payment received in FastDL. Account credited with ${formatted} Naira.`;
  }

  // 1. Try native Capacitor Text-to-Speech plugin for APK Android apps
  try {
    const rate = voicePersona === 'male' ? 0.82 : voicePersona === 'female' ? 0.85 : 0.95;
    const pitch = voicePersona === 'male' ? 0.7 : voicePersona === 'female' ? 1.2 : 1.5;
    await TextToSpeech.speak({
      text,
      lang: 'en-US',
      rate,
      pitch,
      category: 'ambient',
    });
    return;
  } catch {
    // Fall back to Web Speech API if not running inside native Capacitor wrapper
  }

  // 2. Fallback to Web Speech API for browser preview
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const utterance = new SpeechSynthesisUtterance(text);

    if (voicePersona === 'child') {
      utterance.pitch = 1.5;
      utterance.rate = 0.95;
    } else if (voicePersona === 'male') {
      utterance.pitch = 0.7;
      utterance.rate = 0.82;
    } else {
      utterance.pitch = 1.2;
      utterance.rate = 0.85;
    }

    const voices = window.speechSynthesis.getVoices();
    if (voices && voices.length > 0) {
      const match = voices.find((v) => {
        const name = v.name.toLowerCase();
        if (voicePersona === 'male') {
          return name.includes('male') || name.includes('david') || name.includes('mark') || name.includes('george') || name.includes('uk english male');
        }
        if (voicePersona === 'child') {
          return name.includes('child') || name.includes('kid') || name.includes('junior');
        }
        return name.includes('female') || name.includes('zira') || name.includes('susan') || name.includes('victoria') || name.includes('google uk english female');
      });
      if (match) {
        utterance.voice = match;
      }
    }

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  } catch {
    // Speech synthesis blocked
  }
}
