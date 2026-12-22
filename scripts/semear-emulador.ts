// Testes sem internet: grava os dados inventados da página de teste no banco de mentira (emulador).
// Uso: npx tsx scripts/semear-emulador.ts <código> [porta]
import { initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getFirestore, setDoc } from 'firebase/firestore';
import { firebaseConfig } from '../src/firebase-config';
import { demoData } from '../src/demo';

const [code, port = '8085'] = process.argv.slice(2);
if (!code) throw new Error('Informe o código');
const db = getFirestore(initializeApp(firebaseConfig));
connectFirestoreEmulator(db, '127.0.0.1', Number(port));
const { settings, months } = demoData();
await setDoc(doc(db, 'households', code, 'meta', 'settings'), settings);
for (const m of months) await setDoc(doc(db, 'households', code, 'months', m.id), JSON.parse(JSON.stringify(m)));
console.log(`ok: ${months.length} meses`);
process.exit(0);
