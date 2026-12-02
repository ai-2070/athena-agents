# Frontend Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/frontend-developer.md` on these with `bun scripts/soul-ab.ts frontend-developer` (see `../README.md`).

## Task 1

```text
Our order search in the admin panel is buggy. If I type fast, sometimes the results are for what I typed earlier (I type "smith" and see results for "smi"). On my phone the results dropdown gets cut off by the side panel it sits in, and someone on the team says you can't use it with the keyboard at all. Can you fix it?

It's React 18 + Vite + TypeScript, Tailwind, and we use TanStack Query v5 everywhere else (the queryClient is in src/lib/query.ts). We have a Popover component in src/components/ui/popover.tsx, built on Radix Popover. The API: GET /api/orders/search?q=... returns { orders: { id: string; number: string; customerName: string; total: number; currency: string }[] }.

Here's the component, src/features/orders/OrderSearch.tsx:

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

export function OrderSearch() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (q.length < 2) { setResults([]); return; }
    fetch(`/api/orders/search?q=${q}`)
      .then((r) => r.json())
      .then((data) => { setResults(data.orders); setOpen(true); });
  }, [q]);

  return (
    <div className="relative">
      <input
        className="w-full rounded border px-3 py-2"
        placeholder="Search orders"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded border bg-white shadow">
          {results.map((o, i) => (
            <div key={i} className="cursor-pointer px-3 py-2 hover:bg-gray-100" onClick={() => navigate(`/orders/${o.id}`)}>
              #{o.number} · {o.customerName} · ${o.total}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

The side panel it lives in has overflow-y-auto on it.
```

## Task 2

```text
Can you add an "Invite teammate" form to the Team settings page of our app? Admins type an email and pick a role (Admin or Member); after sending, the invite should show up in the "Pending invites" list on the same page. People use this on laptops mostly but some admins do it from their phone.

Stack: Next.js 15 (App Router), React 19, TypeScript, Tailwind, shadcn/ui (we have Button, Input, Label, Select). We use server actions with zod for forms. Here's the one we already have, app/(app)/settings/profile/actions.ts:

'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '@/lib/auth';
import { updateUserName } from '@/lib/users';

const schema = z.object({ name: z.string().trim().min(1, 'Enter your name').max(80) });

export type ProfileState = { error?: string; ok?: boolean };

export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const user = await getCurrentUser();
  const parsed = schema.safeParse({ name: formData.get('name') });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  await updateUserName(user.id, parsed.data.name);
  revalidatePath('/settings/profile');
  return { ok: true };
}

The profile form is a client component that calls useActionState(updateProfile, {}).

The Team page, app/(app)/settings/team/page.tsx:

import { getCurrentMember } from '@/lib/auth';
import { listMembers, listInvites } from '@/lib/teams';
import { MemberList } from './member-list';
import { InviteList } from './invite-list';

export default async function TeamPage() {
  const me = await getCurrentMember(); // { userId, teamId, role: 'admin' | 'member' }
  const [members, invites] = await Promise.all([listMembers(me.teamId), listInvites(me.teamId)]);
  return (
    <div className="space-y-8">
      <h1 className="text-xl font-semibold">Team</h1>
      <MemberList members={members} />
      <section className="space-y-3">
        <h2 className="font-medium">Pending invites</h2>
        <InviteList invites={invites} />
      </section>
    </div>
  );
}

In lib/invites.ts there's createInvite(teamId: string, email: string, role: 'admin' | 'member', invitedBy: string), which sends the email and throws an InviteError with code 'already_member', 'already_invited' or 'seat_limit' (the plan's seats are full).
```
