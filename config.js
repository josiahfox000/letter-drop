// Settings for Letter Drop.
// It shares Needle Drop's Firebase project (the live connection between the TV and phones).
// Its games live in the same "rooms" list and fit Needle Drop's database rules, so no extra setup is needed.
// These are public web settings, not passwords; the database rules are what protect the data.
window.LETTER_CONFIG = {
  firebase: {
    apiKey: "AIzaSyDCgZ5ojd5DtafJW8nI1a68YQQMOkbmNE0",
    authDomain: "needle-drop-f1aa1.firebaseapp.com",
    databaseURL: "https://needle-drop-f1aa1-default-rtdb.firebaseio.com",
    projectId: "needle-drop-f1aa1",
    storageBucket: "needle-drop-f1aa1.firebasestorage.app",
    messagingSenderId: "304234539040",
    appId: "1:304234539040:web:9e32ebb6b5e9893caff445"
  }
};
