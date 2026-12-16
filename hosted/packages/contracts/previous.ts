// These reviewed revisions support reading old projects and identifying
// prior Azure runs for recovery. Never dispatch their workflows. The pin
// audit checks both values against each historical tree without running it.
export const previousStarters: Readonly<
  Record<string, { source: string; workflow: string; supportsDecimal?: true }>
> = {
  "27ad578acbe51bd3ee826e5aa3a3d35440d550e5": {
    source: "sha256:9caa1ad0cca662ef75a2a88c5c0c9d1628f91ac90f136b39f1da57ceab966287",
    workflow: "28e5e2b9065ebe01669111f6fe65a495c420849a",
  },
  c847922ec111f34c04d887ba4c22eada48a7fd10: {
    source: "sha256:9d0e8d64972affb02715b10a2c58fe2e7ccba3f7869c4862c6e95a849aaf1698",
    workflow: "b465931d86223d3b98df7dda0fe53ccbb27e31a2",
  },
  e9364b62103fd3c773b8670fab9ecb8975a318db: {
    source: "sha256:ae64c5bf6e12081c0918701c8ee2a7bd5753ca2a0661cd2e0052232a6b0b83ed",
    workflow: "a01a328704b8bdd5db3f80b17437ad3276f53c78",
  },
  d42b37207715c1494451fd34ccaede48782f6d8d: {
    source: "sha256:91c347dc56c624d60b27ecbd3f75f2018f828c2e00c8abd3ae48b7e5427ba8ce",
    workflow: "30664b8b895ba4421aed3b8941076e31f370ee72",
  },
  "04b4b10e04264e1e7e0d5e9be862da269ffbf836": {
    source: "sha256:cd4963ef4aca5f0cfbffb343750d6584b03293e7be159005572a5b8ced395577",
    workflow: "93b8a38e17315393badefda48713a30fe00655bb",
  },
  e97f85e0db75bb718dc8c67cc9ec1192526032c2: {
    source: "sha256:bac2bc6e997c7d08f86d8772993bcadb5ef45fea6e383a591e4a6726ded5836a",
    workflow: "b1de5e8fa4f5cb0e1dc593d8bb955b13eed7d288",
  },
  a28a3d910016a9a7158cb957054a58824b018bb8: {
    source: "sha256:4e310c11f79894bc75ae822c3af4c7be280248756f96683b2d4f7c7bc1cf5319",
    workflow: "b57517eabeb2fbcfccd578e45db53848325687cd",
  },
  b7b2a8ed5a7ed78b6df491713ffccc0cec19f1f4: {
    source: "sha256:49119b6227d8e99ce1dd93597d7600528884029f785dfb2faba9a2a86c77b128",
    workflow: "c0f7c38623cff7f0ab64ac2c21d3d3d769ddbe8f",
  },
  "71124bc19de8f4ec5350c9d77da72b36702d495d": {
    source: "sha256:b90698a22b218f609548782a4613cae1f9244748821583d75d0ffe51175824c4",
    workflow: "d30f82579dfe13c24767ae86f444a970ccf28cc8",
  },
  bee7526e78053233c7a6571dc3ba5aa33f2e9a4a: {
    source: "sha256:e58be61baa58592753a142e458d16789e26cff604e0f1b8eafb29fefdeef5d7e",
    workflow: "4646749b21a527108fa07e3c382d2cc45e7a9411",
  },
  "2e8854d5ef4526516c75217f3b9502a16421c015": {
    source: "sha256:48c667eca5058252a2c5505fe12f32d3d977091a3ee842ed105960cab8a5ace7",
    workflow: "ba67ade53a3536f49da9a174586f9a34be293acf",
    supportsDecimal: true,
  },
  a4871fd02262e0ae9c83b9fc11c1d0793d1d8cf9: {
    source: "sha256:6a416cbec32d70dd813109766f95c64caa27ed7f782bbdaf774c70272389fdb0",
    workflow: "aea74d12c978242a206ff14221aeb657520979a3",
    supportsDecimal: true,
  },
};
