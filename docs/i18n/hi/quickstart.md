Status: machine draft. Native-speaker review has not been done.

# त्वरित आरंभ

LocalSutra AI एक ऑफ़लाइन-प्रथम कमांड-लाइन उपकरण है। यह जाँचता है कि कोई मॉडल आपकी RAM या VRAM में समाएगा या नहीं, कोई कार्यभार कितनी तेज़ी से चल सकता है (लेबल ईमानदार रहते हैं), Ollama या llama.cpp लूपबैक पर जवाब देता है या नहीं, और आपका स्टैक नेटवर्क पर क्या दिखाता है।

कोई API कुंजी नहीं। कोई खाता नहीं। डिफ़ॉल्ट रूप से कोई नेटवर्क नहीं। एकमात्र अंतर्निहित बाहरी पथ वैकल्पिक `intel --sync` है, और केवल अनुमति-सूची वाले होस्ट तक।

हर संख्या का लेबल होता है: measured, estimated, reported by the runtime, not run, या unknown। Intel उत्तर कहते हैं "no known issue in bundle dated X"। वे पूर्ण सुरक्षा निर्णय नहीं हैं।

## 20 सेकंड में शुरुआत

Node.js 22 या नया संस्करण चाहिए।

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

वैकल्पिक वैश्विक इंस्टॉल:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

Git क्लोन से, बिना वैश्विक इंस्टॉल के:

```bash
node packages/cli/index.mjs doctor
```

रिपोर्ट एक साथ `.json`, `.md`, और `.html` के रूप में लिखी जाती हैं। `--force` मौजूदा सेट को बदल देता है।

## तीन कमांड

- `doctor` - हार्डवेयर प्रोफ़ाइल (CPU, RAM, डिस्क, और GPU जब वह उपकरण मौजूद हो)।
- `fit` - मॉडल-मेमोरी का अनुमानित फ़िट। यह वादा नहीं करता कि मॉडल लोड होगा।
- `probe` - Ollama या llama.cpp के लिए लूपबैक रनटाइम स्वास्थ्य। यह इन्फ़रेंस नहीं है।

यह पृष्ठ इस भाषा के पाठकों के लिए एक मशीन ड्राफ्ट है। यह समीक्षित अनुवाद नहीं है।
