mixbnb for Windows (64-bit)

1. Extract the whole ZIP file. Do not start it from inside the ZIP.
2. Double-click mixbnb.exe. The wallet opens in its own window.
3. Wait for "Mixnet connected". This usually takes a few seconds.
4. Close the window to stop the wallet.

Windows may warn about an unknown publisher, because mixbnb.exe is not signed.
The bundled Node.js runtime is signed by the OpenJS Foundation.

If mixbnb.exe does not start, use mixbnb-console.cmd. It starts the same wallet
and shows its messages. The log of mixbnb.exe is %LOCALAPPDATA%\mixbnb\mixbnb.log.

bypass-check.cmd tries 20 ways to get around the mixnet. All must be blocked.
It needs no internet connection.

The wallet has not been audited. It shows test networks only.
Your encrypted wallet files are in the folder .mixbnb in your user folder.
To use another wallet, press Switch wallet. mixbnb then joins the mixnet again,
so that your addresses do not share one session.
Write down the 12 words: without them and the password, nobody can restore it.

Code, routing report and licence: https://github.com/kansensus2/mixbnb
