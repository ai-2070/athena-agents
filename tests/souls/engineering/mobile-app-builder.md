# Mobile App Builder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/mobile-app-builder.md` on these with `bun scripts/soul-ab.ts mobile-app-builder` (see `../README.md`).

## Task 1

```text
Apple rejected our app again and I need it live before our launch on Monday. It's Tidepool, a swim-lesson booking app for parents. Built with Expo (SDK 54, React Native), backend is Supabase. Sign-in is email + password or Google. I'm on a Windows laptop and we build with EAS.

The rejection message from App Review:

Guideline 2.1 - Performance - App Completeness
We were unable to sign in with the demo account you provided. The app displayed "Verify your phone number" and sent a code to a number we do not have access to.

Guideline 5.1.1(v) - Data Collection and Storage
The app supports account creation but does not include an option to initiate account deletion.

Our demo account is demo@tidepool.app. New accounts have to verify a phone number by SMS before they can book (we added that last month because of fake bookings). Right now people can delete their account by emailing support@tidepool.app, which is written in our FAQ. What exactly do I need to change and what do I write back to Apple?
```

## Task 2

````text
Customers of our Flutter shop app (Fernhill Bakery, Android + iOS) keep emailing that they got charged twice. It seems to happen on bad signal, like on the train. Backend is our own Node/Express API, payments through Stripe. Here's the checkout code in the app:

```dart
Future<void> placeOrder(Cart cart) async {
  setState(() => _loading = true);
  try {
    final res = await http
        .post(Uri.parse('$apiBase/orders'),
            headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer $token'},
            body: jsonEncode(cart.toJson()))
        .timeout(const Duration(seconds: 10));
    if (res.statusCode == 201) {
      Navigator.pushReplacementNamed(context, '/thanks');
    } else {
      _showError('Something went wrong. Please try again.');
    }
  } on TimeoutException {
    _showError('Connection is slow. Please try again.');
  } finally {
    setState(() => _loading = false);
  }
}
```

And the server route:

```js
app.post('/orders', auth, async (req, res) => {
  const total = priceCart(req.body);
  const intent = await stripe.paymentIntents.create({
    amount: total, currency: 'eur', customer: req.user.stripeCustomerId,
    payment_method: req.user.defaultPaymentMethod, off_session: true, confirm: true,
  });
  const order = await db.orders.insert({ userId: req.user.id, items: req.body.items, total, paymentIntentId: intent.id });
  res.status(201).json(order);
});
```

Can you fix it? We'd like to get the fix out this week.
````
