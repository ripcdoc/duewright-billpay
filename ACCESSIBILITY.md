# Accessibility

Duewright should be usable by everyone in a household who pays the bills, including people who need large text, strong contrast or big buttons.

This page says only what has really been checked. Duewright has not had an accessibility audit, and we do not claim that it meets a standard such as WCAG.

## What is checked on every change

Automated tests check these:

- **Contrast.** The app's text colors stand out from their backgrounds by at least 4.5 to 1, in light and in dark.
- **Large text.** With text at twice the normal size on a narrow phone screen, the main screens still fit without scrolling sideways.

## What it is built to do

These are rules we follow, but they are not fully tested:

- Buttons and links are large enough to tap easily, at least 48 pixels.
- A status is always given in words, never by color alone.
- The item you have reached with the keyboard has a visible outline.
- The sign-in page stays still if your device is set to reduce motion.

## What has not been tested

- Screen readers, such as VoiceOver, TalkBack, NVDA or JAWS
- Using the whole app with only a keyboard, or by voice
- Browsers other than Chrome, in the automated tests
- The user manual PDF

If you use any of these, hearing what works and what does not would help.

## Tell us about a problem

Open a [bug report](https://github.com/ripcdoc/duewright-billpay/issues/new?template=bug.yml) and say which screen it is, what got in the way, and the device and browser you use. You do not need to explain why you need it or send a picture. Reports are public, so use made-up names and amounts.

One person maintains Duewright in their spare time, so a reply may take a week or more. Problems that stop someone from paying a bill come first.
