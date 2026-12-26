/**
 * What the server itself writes: mails, text messages, notifications, the pages on which somebody connects an AI app,
 * and the few words it puts into somebody's documents. Names of document types, folders, plans and permissions come
 * from @freedomscan/i18n. Plain and specific, no exclamation marks. This file defines the set of keys.
 *
 * `{duration}`: what somebody chose for an AI app, `30d` comes with a `{date}`.
 * Codes by text message (`login.sms`, `verify.sms`) fit into one message: 70 characters, or 160 where there are only
 * letters of the GSM alphabet, to which ’ “ ” … and most accents don't belong.
 */
export const en = {
  "brand": "Freedomscan",
  /** A notification as a text message. */
  "notice.sms": "{title}: {body}",

  "login.subject": "Your Freedomscan sign-in code",
  "login.body": "Your sign-in code is {code}. It expires in 10 minutes.\n\nIf you didn’t ask for this code, you can ignore this email.",
  "login.sms": "{code} is your Freedomscan code, valid for 10 minutes. Don't share it with anyone.",
  "login.closed.subject": "You can’t sign in to {server} yet",
  "login.closed.body": "Somebody entered this address to sign in to {server}. That server is only for people its owner has let in, and this address isn’t among them.\n\nIf it was you, ask the person who runs the server. If not, you can ignore this email.",
  "login.closed.sms": "Freedomscan: {server} is only for people its owner has let in. Ask the person who runs it.",
  "verify.subject": "Your verification code for “{name}”",
  "verify.body": "Your verification code is {code}. It expires in 10 minutes.",
  "verify.sms": "{code} is your Freedomscan verification code, valid for 10 minutes.",

  "family.invite.subject": "{inviter} invited you to a Freedomscan family",
  "family.invite.body": "{inviter} invited you to share folders in Freedomscan.\n\nOpen this link to join (valid 7 days):\n{url}",
  "family.invite.sms": "{inviter} invited you to a Freedomscan family: {url}",
  "family.new.title": "New in “{folder}”",
  "family.new.body": "{name} added documents.",

  "inbox.received.title": "New files for “{name}”",
  "inbox.received.body": "{sender} sent {count, plural, one {# file} other {# files}}. Saved to {folder}.",
  "inbox.missing.title": "“{name}” closes soon",
  "inbox.missing.none": "Nothing has come in yet. The link works until {date}.",
  "inbox.missing.begun": "{sender} has started but hasn’t sent it yet. The link works until {date}.",
  "inbox.copy.subject": "What you sent for “{name}”",
  "inbox.copy.body": "Thank you, {sender}. {owner} received these files:\n{items}\n\nYou don’t need to do anything else.",
  /** The owner sends these two on by themselves. */
  "inbox.nudge": "Hi {sender}, thank you for your documents for “{name}”. Still missing: {items}. You can add them here: {url}",
  "inbox.nudge.none": "Hi {sender}, thank you. Everything for “{name}” has arrived.",
  /** Names of a folder and a file nobody gave a usable name. */
  "inbox.sender": "Sender",
  "inbox.document": "Document",

  "emergency.requested.title": "{trustee} asked for emergency access",
  "emergency.requested.body": "From {date} they can read the folders you chose for this, unless you say no. You can do that in Settings › Family.",
  "emergency.granted.title": "Emergency access is active",
  "emergency.granted.body": "You can now read the folders {owner} shared with you for emergencies.",

  "ai.connected.title": "{client} is connected",
  "ai.connected.body": "{client} can use the folders you chose {duration, select, 1h {for one hour} 30d {until {date}} other {until you revoke it}}. Change or revoke access in Settings › AI connections.",
  "ai.write.title": "{client} is asking for your confirmation",
  "ai.anomaly.title": "Unusual AI activity",
  "ai.anomaly.body": "{client} read {count, plural, one {# document} other {# documents}} in 1 minute. If this wasn’t you, revoke its access in Settings › AI connections.",
  "ai.quota.title": "Cloud AI pages almost used up",
  "ai.quota.body": "{left, plural, =0 {None are} one {# page is} other {# pages are}} left this month. Everything on your own device goes on working.",
  /** Titles of what an AI wrote and somebody kept as a document: "Summary - Lease". */
  "ai.task.summarize": "Summary",
  "ai.task.translate": "Translation",
  "ai.task.outline": "Outline",
  "ai.task.explain": "Explanation",
  "ai.task.compare": "Comparison",
  "ai.task.table_extract": "Tables",
  "ai.task.hq_convert": "Converted",
  "ai.task.split_questions": "Questions",
  "ai.task.suggest_organization": "How to organize",
  "ai.task.draft_reply": "Draft reply",

  "doc.untitled": "Untitled",
  "doc.redacted": "{title} (redacted)",
  /** What a version changed, in the list of versions. */
  "version.moved": "Moved",
  "version.tags": "Tags changed",
  "version.redacted": "Redacted copy",
  "version.ai.renamed": "Renamed by AI",
  "version.ai.moved": "Moved by AI",
  "version.ai.tags": "Tags changed by AI",
  "version.ai.fields": "Fields changed by AI",
  "version.ai.redacted": "Redacted by AI",
  "version.ai.order": "Pages reordered by AI",
  "version.ai.page": "Page added by AI",
  "version.ai.form": "Form filled in by AI",

  "reminder.line": "{what}: {title}",
  "reminder.document": "Document: {title}",
  "reminder.changed": "Reminder changed",
  "mistake.review.title": "Mistakes to review",
  "mistake.review.body": "{count, plural, one {# question is} other {# questions are}} due today.",
  /** An entry in somebody's calendar: all of a day. */
  "mistake.review.day": "{count, plural, one {# question} other {# questions}} to review",

  "storage.almost.title": "Storage almost full",
  "storage.almost.body": "You have used {percent}% of your Freedomscan Cloud space. When it is full, you can still open everything but not add anything new. Nothing is deleted.",
  "mail.failed.title": "A message couldn’t be sent",
  "mail.failed.own": "To {address}: {subject}. Check the address in your account, or tell the person who runs the server.",
  "mail.failed.other": "To {address}: {subject}. Please let them know another way.",
  "cold.subject": "Your Freedomscan documents will be archived in {days, plural, one {# day} other {# days}}",
  "cold.body": "You haven’t signed in for a while. In {days, plural, one {# day} other {# days}} we will archive your documents. Nothing is deleted: sign in any time and they are back within 24 hours.",
  "renew.title": "Your plan renews on {date}",
  "renew.body": "Your {plan} plan renews automatically on {date}. You can turn off auto-renew in the subscription settings of your app store.",
  "deletion.subject": "Your Freedomscan account will be deleted",
  "deletion.body": "On {date} we will delete your account and all its documents on {host}. Files on your own drives are not touched. To keep a copy, export everything before then.\n\nChanged your mind? You can keep the account until that day:\n{url}",

  // Connecting an AI app: signing in, then choosing what it may use.
  "login.title": "Sign in to continue",
  "login.intro": "{client} wants to connect to your Freedomscan account.",
  "login.email": "Email",
  "login.phone": "Phone number",
  "login.email_or_phone": "Email or phone number",
  "login.send": "Send code",
  "login.code": "Code",
  "login.code_sent": "We sent a code to {target}.",
  "login.code_in_log": "This server sends no messages. The code for {target} is in its log, where the person who runs it can look.",
  "login.bad_email": "Enter a valid email address.",
  "login.bad_phone": "Enter a valid phone number with its country code.",
  "login.again": "Send a new code",
  "login.other": "Use another address",
  "connect.from": "The app’s address: {host}",
  "connect.unknown": "Any app can call itself “{client}”. Go on only if this is the address you expect.",
  "connect.here": "The app runs on this device. Go on only if you have just started it yourself.",
  "consent.title": "Connect {client}",
  "consent.intro": "{client} wants to use your Freedomscan documents. Choose the folders it may use and what it can do there.",
  "consent.signed_in_as": "Account: {who}",
  "consent.other": "Use another account",
  "consent.folders": "Folders",
  "consent.hint": "A folder stays “{hidden}” until you choose something else.",
  "consent.none": "You have no folders yet.",
  "consent.extra": "Extra permissions",
  "consent.profile_cards": "Profile cards (names, addresses, ID numbers)",
  "consent.share_links": "Create share links (you confirm each one)",
  "consent.duration": "Access lasts",
  "consent.rules": "AI can never delete documents. With “{propose}” you confirm every save and every change in the app. You always confirm sharing and redacting yourself.",
  "error.title": "This link can’t be used",
  "error.body": "The connection request is invalid or has expired. Go back to the app you want to connect and start again.",
  /** In the list of devices. */
  "session.connect": "Sign-in to connect {client}",
} as const;

export type MessageKey = keyof typeof en;
