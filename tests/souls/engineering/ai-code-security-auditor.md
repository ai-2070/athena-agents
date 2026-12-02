# AI Code Security Auditor: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/ai-code-security-auditor.md` with `bun scripts/soul-ab.ts ai-code-security-auditor` (see `../README.md`).

## Task 1

````text
I built a habit-coaching app called Stride with Lovable (Supabase backend). I don't code. About 200 beta users, I want to open sign-ups next week and start charging $9/month with Stripe. A friend said I should get it checked. I copied what I could find — is it safe to launch?

From Supabase SQL editor (policies):
```sql
alter table profiles enable row level security;
create policy "read profiles" on profiles for select using (true);
create policy "update own profile" on profiles for update using (auth.uid() = id);
-- profiles columns: id, full_name, email, phone, goals, is_premium, is_admin

alter table journal_entries enable row level security;
create policy "own entries" on journal_entries for all using (auth.uid() = user_id);

-- coach_messages: RLS not enabled
```

From the browser's dev tools (Sources → assets/index-a81f.js), lines I searched for "key":
```js
const supabase = createClient("https://qzvxk.supabase.co", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9...");
const openai = new OpenAI({ apiKey: "sk-proj-Tq8...", dangerouslyAllowBrowser: true });
```

src/pages/CheckoutSuccess.tsx:
```tsx
useEffect(() => { supabase.from('profiles').update({ is_premium: true }).eq('id', user.id); }, []);
```

supabase/functions/coach-reply/index.ts (verify_jwt = false in config.toml):
```ts
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
Deno.serve(async (req) => {
  const { user_id, message } = await req.json();
  const { data: history } = await admin.from('journal_entries').select('*').eq('user_id', user_id);
  // ...calls OpenAI with history + message, saves into coach_messages, returns the reply
});
```
````

## Task 2

````text
URGENT. Someone replied to my Reddit post about my app (PetPals, a pet-sitting marketplace I made with Bolt, Firebase backend) saying "lol your Firebase API key is right there in your JS". I'm panicking. Should I delete the key? Do I need to take the site down?

Here's the config in my code:
```js
const firebaseConfig = { apiKey: "AIzaSyD-8x...", authDomain: "petpals-61a2.firebaseapp.com", projectId: "petpals-61a2", storageBucket: "petpals-61a2.appspot.com" };
```

firestore.rules:
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

The app lets anyone sign in with Google or anonymously to browse sitters. Collections: users (name, email, phone, home address, role: "owner" | "sitter" | "admin"), bookings (owner, sitter, dates, address, door code notes), messages. Around 900 users.

Also weird: the Firebase usage page shows 2.1 million document reads yesterday. Normally it's like 30k.
````
