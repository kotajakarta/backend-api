import 'dotenv/config';
import { PrismaService } from '../common/prisma/prisma.service.js';

const DATA_PENEMPATAN: Record<string, Record<string, string[]>> = {
  ADANA: {
    'SİLİFKE': ['DERVİŞLİ'],
    'YENİŞEHİR': ['BEDİA SULTAN'],
  },
  AFYON: {
    'AFYON MERKEZ': ['ARİF AHMET'],
  },
  ANKARA: {
    DEMET: ['YAKACIK'],
  },
  BOLU: {
    'DÜZCE': ['DOĞANLI'],
    MERKEZ: ['AKÇABEY'],
    ZONGULDAK: ['KİLİMLİ HİSARTEPE'],
  },
  'DENİZLİ': {
    'MERKEZEFENDİ': ['MERKEZEFENDİ'],
    'MUĞLA': ['FETHİYE ÇAMLICA'],
    'NAZİLLİ': ['YEŞİLYURT'],
    TAVAS: ['GÜNEŞ'],
  },
  'İZMİR': {
    'MANİSA': ['VALİDE SULTAN'],
  },
  'İZMİT-ADAPAZARI': {
    YALOVA: ['ÇİFTLİKKÖY'],
  },
  'KARABÜK': {
    KASTAMONU: ['FERHAN SULTAN'],
    KONAK: ['SAFRANBOLU'],
  },
  'KAYSERİ': {
    'KUŞÇULU': ['VALİDE SULTAN'],
    TALAS: ['SADABAD'],
  },
  KONYA: {
    'SELÇUKLU': ['ESENTEPE'],
  },
  'KÜTAHYA': {
    'ÇAMLICA': ['DABLAK'],
    EMET: ['EMET'],
  },
  'RİZE': {
    MERKEZ: ['İKİZDERE'],
  },
  SAMSUN: {
    ATAKUM: ['ESENEVLER'],
    'İLKADIM': ['TEPECİK'],
  },
  'SİVAS': {
    'SUŞEHRİ': ['SARICA'],
  },
  TRABZON: {
    'GİRESUN': ['KESAP'],
    'GÖRELE': ['EYNESİL'],
  },
  TRAKYA: {
    'ÇANAKKALE': ['ESENTEPE'],
  },
};

async function main() {
  const prisma = new PrismaService();
  await prisma.onModuleInit();

  let bolgeCount = 0;
  let mintikaCount = 0;
  let yurtCount = 0;

  try {
    for (const [bolgeNama, mintikaMap] of Object.entries(DATA_PENEMPATAN)) {
      const bolge = await prisma.bolgeTurkiye.upsert({
        where: { nama: bolgeNama },
        update: {},
        create: { nama: bolgeNama },
      });
      bolgeCount++;

      for (const [mintikaNama, yurtList] of Object.entries(mintikaMap)) {
        const mintika = await prisma.mintikaTurkiye.upsert({
          where: { bolgeId_nama: { bolgeId: bolge.id, nama: mintikaNama } },
          update: {},
          create: { bolgeId: bolge.id, nama: mintikaNama },
        });
        mintikaCount++;

        for (const yurtNama of yurtList) {
          await prisma.yurtTurkiye.upsert({
            where: { mintikaId_nama: { mintikaId: mintika.id, nama: yurtNama } },
            update: {},
            create: { mintikaId: mintika.id, nama: yurtNama },
          });
          yurtCount++;
        }
      }
    }

    console.log(`Selesai seed penempatan Turkiye: ${bolgeCount} Bölge, ${mintikaCount} Mıntıka, ${yurtCount} Yurt.`);
  } finally {
    await prisma.onModuleDestroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
