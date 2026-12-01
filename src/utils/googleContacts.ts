import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebase';

export interface GoogleContactItem {
  name: string;
  phoneNumber: string;
}

export async function fetchGoogleContacts(): Promise<GoogleContactItem[]> {
  if (!auth) throw new Error('Firebase Auth not initialized');
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/contacts.readonly');
  provider.addScope('https://www.googleapis.com/auth/user.phonenumbers.read');

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Failed to obtain Google Contacts access token.');
  }

  const res = await fetch('https://people.googleapis.com/v1/people/me/connections?personFields=names,phoneNumbers', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error('Failed to fetch Google Contacts');
  }

  const data = (await res.json()) as {
    connections?: Array<{
      names?: Array<{ displayName?: string }>;
      phoneNumbers?: Array<{ value?: string }>;
    }>;
  };

  const contacts: GoogleContactItem[] = [];
  for (const person of data.connections || []) {
    const name = person.names?.[0]?.displayName || 'Contact';
    const phone = person.phoneNumbers?.[0]?.value || '';
    if (phone) {
      contacts.push({ name, phoneNumber: phone });
    }
  }
  return contacts;
}
