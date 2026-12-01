import type { User } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, OperationType } from '../firebase';
import type { Transaction, UserProfile } from '../types/banking';

export async function ensureFirebaseAuthUser(): Promise<User | null> {
  if (!auth) return null;
  return auth.currentUser;
}

function logFirestoreSyncIssue(error: unknown, operationType: OperationType, path: string): void {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.warn('Firestore sync warning:', JSON.stringify(errInfo));
}

function mapTransactionStatusForFirestore(
  status: Transaction['status']
): 'Successful' | 'Pending' | 'Failed' | 'Reversed' {
  if (status === 'Successful' || status === 'Failed' || status === 'Reversed') {
    return status;
  }
  return 'Pending';
}

export async function syncWalletToFirestore(
  uid: string,
  profile: UserProfile,
  balance: number,
  earnedToday: number,
  businessSalesToday: number,
  cashbackBalance: number,
  checkedInToday: boolean,
  hideBalance: boolean,
  loanLimit: number,
  loanActive: number
): Promise<void> {
  if (!db || !uid || !auth.currentUser) return;
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    const tier = ['Tier 1', 'Tier 2', 'Tier 3'].includes(profile.tier) ? profile.tier : 'Tier 1';
    const mutableFields = {
      firstName: (profile.firstName || 'Customer').slice(0, 60),
      balance: Math.max(0, Number(balance || 0)),
      earnedToday: Math.max(0, Number(earnedToday || 0)),
      businessSalesToday: Math.max(0, Number(businessSalesToday || 0)),
      cashbackBalance: Math.max(0, Number(cashbackBalance || 0)),
      checkedInToday: Boolean(checkedInToday),
      hideBalance: Boolean(hideBalance),
      loanEligibleLimit: Math.max(0, Number(loanLimit || 30000)),
      loanActiveBalance: Math.max(0, Number(loanActive || 0)),
      loanDueDate: '30 days from disbursement',
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        tier,
        loanInterestRate: 3.0,
        createdAt: serverTimestamp(),
        ...mutableFields,
      });
    } else {
      await updateDoc(ref, mutableFields);
    }
  } catch (err) {
    logFirestoreSyncIssue(err, OperationType.WRITE, path);
  }
}

export async function syncPrivateProfileToFirestore(uid: string, profile: UserProfile): Promise<void> {
  if (!db || !uid || !auth.currentUser) return;
  const path = `users/${uid}/private/info`;
  try {
    const ref = doc(db, 'users', uid, 'private', 'info');
    const snap = await getDoc(ref);
    const mutableFields = {
      fullName: (profile.fullName || profile.firstName || 'Customer').slice(0, 100),
      phone: (profile.phone || '').slice(0, 30),
      normalizedPhone: (profile.normalizedPhone || '').slice(0, 20),
      email: (profile.email || '').slice(0, 120),
      hasPin: Boolean(profile.hasPin ?? true),
      bvnVerified: Boolean(profile.bvnVerified),
      ninVerified: Boolean(profile.ninVerified),
      biometricsEnabled: Boolean(profile.biometricsEnabled),
      twoFactorEnabled: Boolean(profile.twoFactorEnabled),
      dailyTransferLimit: Math.min(
        5000000,
        Math.max(50000, Number(profile.dailyTransferLimit || 50000))
      ),
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      const accountNumber = String(profile.accountNumber || '').replace(/\D/g, '');
      if (accountNumber.length !== 10 || !(profile.phone || '').trim()) return;
      await setDoc(ref, {
        ownerId: uid,
        accountNumber,
        createdAt: serverTimestamp(),
        ...mutableFields,
      });
    } else {
      await updateDoc(ref, mutableFields);
    }
  } catch (err) {
    logFirestoreSyncIssue(err, OperationType.WRITE, path);
  }
}

export async function syncTransactionToFirestore(uid: string, transaction: Transaction): Promise<void> {
  if (!db || !uid || !auth.currentUser) return;
  const docId = String(transaction.id || transaction.reference || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  const safeRef = String(transaction.reference || docId).replace(/[^A-Za-z0-9_\-]/g, '');
  if (!docId || safeRef.length < 4 || !(transaction.amount > 0)) return;
  const path = `users/${uid}/transactions/${docId}`;
  try {
    const txRef = doc(db, 'users', uid, 'transactions', docId);
    const snap = await getDoc(txRef);
    const mappedStatus = mapTransactionStatusForFirestore(transaction.status);

    if (!snap.exists()) {
      await setDoc(txRef, {
        ownerId: uid,
        title: String(transaction.title || 'Transaction').slice(0, 140),
        counterparty: String(transaction.counterparty || 'Customer').slice(0, 100),
        bankName: String(transaction.bankName || 'E&M Pay').slice(0, 100),
        accountNumber: String(transaction.accountNumber || '0000000000').slice(0, 40),
        amount: Number(transaction.amount),
        type: transaction.type === 'credit' ? 'credit' : 'debit',
        category: transaction.category,
        timestampLabel: String(transaction.timestamp || 'Recent').slice(0, 60),
        reference: safeRef.slice(0, 64),
        status: mappedStatus,
        ...(transaction.note ? { note: String(transaction.note).slice(0, 140) } : {}),
        createdAt: serverTimestamp(),
      });
    } else if (
      snap.data()?.status === 'Pending' &&
      (mappedStatus === 'Successful' || mappedStatus === 'Failed' || mappedStatus === 'Reversed')
    ) {
      await updateDoc(txRef, {
        status: mappedStatus,
        ...(transaction.note ? { note: String(transaction.note).slice(0, 140) } : {}),
      });
    }
  } catch (err) {
    logFirestoreSyncIssue(err, OperationType.WRITE, path);
  }
}

