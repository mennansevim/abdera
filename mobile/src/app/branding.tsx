// Okulun uygulama içinde görünen adı ve logosu. Yalnızca Yönetici açabilir (kök yerleşimde Admin koruması);
// asıl yetki denetimi sunucuda: /api/instance/profile ve /logo AdminOnly'dir ve audit_log'a yazar.
// Telefondaki simge ve uygulama adı buradan değişmez; onlar okula özel derlemeyle gelir (app.config.ts).
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BrandLogo } from '@/components/brand-logo';
import { Button, Card, Field, Loading, Message, Screen, SectionTitle, T } from '@/components/ui';
import { radius, space } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { type Branding, MAX_LOGO_BYTES, useBranding, useRemoveLogo, useUpdateSchoolName, useUploadLogo } from '@/lib/branding';

export default function BrandingScreen() {
  const brand = useBranding();
  // Form alanları profil geldikten sonra onunla başlar.
  if (brand.loading) {
    return (
      <Screen edges={['bottom']}>
        <Loading />
      </Screen>
    );
  }
  return <BrandingForm brand={brand} />;
}

function BrandingForm({ brand }: { brand: Branding }) {
  const update = useUpdateSchoolName();
  const upload = useUploadLogo();
  const remove = useRemoveLogo();
  const [logoError, setLogoError] = useState<string | null>(null);
  const [name, setName] = useState(brand.name);
  const [shortName, setShortName] = useState(brand.shortName);
  const [saved, setSaved] = useState(false);

  const changed = name.trim() !== brand.name || shortName.trim() !== brand.shortName;

  function save() {
    setSaved(false);
    update.mutate(
      { name: name.trim(), shortName: shortName.trim(), primaryColor: brand.primaryColor },
      { onSuccess: () => setSaved(true) },
    );
  }

  async function pickLogo() {
    setLogoError(null);
    // iOS'un sistem seçicisi galeri izni istemez; yalnızca seçilen görsel uygulamaya gelir.
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
      // HEIC yerine JPEG/PNG gelsin; sunucu yalnızca PNG/JPEG/WebP kabul eder.
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_LOGO_BYTES) {
      setLogoError(`Bu görsel ${Math.ceil(asset.fileSize / 1024)} KB; logo en fazla 512 KB olabilir. Daha küçük bir görsel seç.`);
      return;
    }
    const mimeType = asset.mimeType ?? 'image/jpeg';
    upload.mutate(
      { uri: asset.uri, mimeType, fileName: asset.fileName ?? `logo.${mimeType.split('/')[1] ?? 'jpg'}` },
      { onError: (error) => setLogoError(errorText(error, 'Logo yüklenemedi.')) },
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Card style={styles.preview}>
        <BrandLogo brand={brand} size={56} radius={radius.control} />
        <View style={{ flex: 1 }}>
          <T tone="title" numberOfLines={1}>
            {shortName.trim() || brand.shortName}
          </T>
          <T tone="muted" numberOfLines={2}>
            {name.trim() || brand.name}
          </T>
        </View>
      </Card>

      <SectionTitle>Okul adı</SectionTitle>
      <Field label="Tam ad" value={name} onChangeText={setName} maxLength={120} autoCapitalize="words" hint="Giriş ekranında ve mesajlarda görünür." />
      <Field label="Kısa ad" value={shortName} onChangeText={setShortName} maxLength={40} autoCapitalize="words" hint="Başlıklarda ve dar alanlarda." />
      {update.error ? <Message text={errorText(update.error, 'Kaydedilemedi.')} /> : null}
      {saved && !changed ? <Message tone="success" text="Kaydedildi. Veliler ve öğretmenler yeni adı bir sonraki açılışta görür." /> : null}
      <Button label="Kaydet" onPress={save} loading={update.isPending} disabled={!changed || !name.trim() || !shortName.trim()} />

      <SectionTitle>Logo</SectionTitle>
      <Card style={styles.logoCard}>
        <BrandLogo brand={brand} size={120} radius={radius.card} />
        <T tone="muted" style={{ textAlign: 'center', fontSize: 13 }}>
          {brand.hasOwnLogo ? 'Okulun logosu' : 'Henüz logo yüklenmedi; okulun baş harfleri görünüyor.'}
        </T>
      </Card>
      {logoError ? <Message text={logoError} /> : null}
      <Button label={brand.hasOwnLogo ? 'Logoyu değiştir' : 'Logo yükle'} onPress={pickLogo} loading={upload.isPending} />
      {brand.hasOwnLogo ? (
        <Button
          label="Logoyu kaldır"
          tone="quiet"
          loading={remove.isPending}
          onPress={() => remove.mutate(undefined, { onError: (error) => setLogoError(errorText(error, 'Logo kaldırılamadı.')) })}
        />
      ) : null}
      <T tone="muted" style={{ fontSize: 13 }}>
        Kare bir görsel seç (PNG, JPEG veya WebP, en fazla 512 KB). Telefondaki uygulama simgesi ve adı mağazadaki
        derlemeyle gelir; buradaki değişiklik uygulamanın içinde görünür.
      </T>
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  logoCard: { alignItems: 'center', gap: space.sm },
});
