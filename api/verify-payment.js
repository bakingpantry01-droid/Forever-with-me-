module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (
    !secret ||
    !secret.startsWith("sk_test_") ||
    !supabaseUrl ||
    !supabaseKey ||
    process.env.VERCEL_ENV !== "preview"
  ) {
    return res.status(503).json({
      error: "Test verification unavailable"
    });
  }

  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Please log in first"
    });
  }

  const reference = req.body?.reference;

  if (
    typeof reference !== "string" ||
    !/^[A-Za-z0-9.=-]{1,100}$/.test(reference)
  ) {
    return res.status(400).json({
      error: "Invalid payment reference"
    });
  }

  try {
    const authResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: authorization
        }
      }
    );

    if (!authResponse.ok) {
      return res.status(401).json({
        error: "Invalid login session"
      });
    }

    const user = await authResponse.json();

    if (!user.id || !user.email || !user.email_confirmed_at) {
      return res.status(403).json({
        error: "Please verify your email"
      });
    }

    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: {
          Authorization: `Bearer ${secret}`
        }
      }
    );

    const payment = await response.json();

    if (!response.ok || !payment.status || !payment.data) {
      return res.status(502).json({
        error: "Unable to verify payment"
      });
    }

    const data = payment.data;

    let metadata = data.metadata;

    if (typeof metadata === "string") {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        metadata = null;
      }
    }

    const verified =
      data.status === "success" &&
      data.domain === "test" &&
      data.reference === reference &&
      data.amount === 29900 &&
      data.currency === "ZAR" &&
      metadata?.user_id === user.id &&
      metadata?.product === "Forever With Me" &&
      metadata?.mode === "test" &&
      data.customer?.email?.toLowerCase() ===
        user.email.toLowerCase();

    if (!verified) {
      return res.status(403).json({
        verified: false,
        error: "Payment verification failed"
      });
    }

    return res.status(200).json({
      verified: true,
      mode: "test",
      reference: reference,
      amount: 29900,
      currency: "ZAR",
      access_granted: false
    });

  } catch {
    return res.status(500).json({
      error: "Payment verification unavailable"
    });
  }
};
