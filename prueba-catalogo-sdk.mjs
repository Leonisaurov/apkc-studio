import test from "node:test";
import assert from "node:assert/strict";
import {
  PROVEEDORES_SDK, ESTADOS_COBERTURA, ESTADOS_CAPACIDAD, PLATAFORMAS_SDK,
  DESCRIPTORES_SDK, JARS_VERIFICADOS, GUIA_JAR_27, GUIA_JAR_28, GUIA_JAR_12,
  validarDescriptor, crearCatalogoSdk, CATALOGO_SDK,
} from "./catalogo-sdk.mjs";

const HISTORICAS = [
  [27, "aosp", 2539054, "1e35fd411b9c4fee48e1da540b15e778ae496353988e1ad9d9f38b3f9145c01d"],
  [28, "aosp", 2628617, "27fdb37bd664ed49be8227fb532045f1f3465fd97649eb703a6bae4eb9d41c31"],
  [29, "aosp", 2751414, "c8eb5aec0269fb0d7becf6afc8c3c41c40ce6b250275857ed3beea2c8624c943"],
  [30, "aosp", 2901002, "c8c2ffe34b199956ebc0b3503ad881e11f3c9f4719bf7b5f4d4bccbe8e8dcbf4"],
  [31, "aosp", 3192793, "7c920716e6e1531e4eba88d84d0fe7abf94e471662117c2e8387e9d9ed6c2722"],
  [32, "aosp", 3196852, "1a9c2ab598b88ae168dd453a55d34ca4db026c5bdba032cd5b78ee0d253d5934"],
  [33, "aosp", 3338420, "4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0"],
  [27, "google", 29515251, "c94be7c1b823cd9672636f92d3c995e85cecb3674b2cbd4e8614db731367dc7f"],
  [28, "google", 46784255, "d20853d289a5161d9cf1c1268d7923076487d4fa68c970b0733e2d5a0ccfc3c5"],
  [29, "google", 21171708, "d4ce0daae1695abc7497009c61237f774f52c6ffdc222784e03f60effb917532"],
  [30, "google", 21500314, "96ccfdc84d15fad4e22d76cbb8ef38b150a4b56327957067875ca7e18113a424"],
  [31, "google", 22022041, "d53c940da56e816deb259c3b43b667b43d82d8615029ee10fa5bff641ef0123d"],
  [32, "google", 26713515, "173d24a7b972769008d3c789073c21b3be6a8ecdbf946bacb9ef261b70fdfa54"],
  [33, "google", 27139018, "fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963"],
  [35, "google", 27092450, "4566663c3876e022b4fa4ced8c8697c4ab1688267f090114fd92d027b32e619b"],
  [34, "google", 26361808, "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"],
  [34, "aosp", 3003638, "930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204"],
];

test("conserva las diecisiete fichas históricas con el mismo orden, tamaño y huella", () => {
  assert.equal(DESCRIPTORES_SDK.length, HISTORICAS.length);
  assert.equal(JARS_VERIFICADOS, DESCRIPTORES_SDK);
  DESCRIPTORES_SDK.forEach((d, i) => {
    assert.deepEqual([d.api, d.tipo, d.bytes, d.sha256], HISTORICAS[i], d.id);
  });
});

test("cada descriptor declara procedencia, cobertura, licencia y capacidades medidas", () => {
  assert.deepEqual(PROVEEDORES_SDK, ["google", "apkc"]);
  assert.ok(ESTADOS_COBERTURA.includes("parcial"));
  assert.ok(ESTADOS_CAPACIDAD.includes("no-medida"));
  const ids = new Set();
  const claves = new Set();
  for (const d of DESCRIPTORES_SDK) {
    validarDescriptor(d);
    assert.equal(ids.has(d.id), false, "id duplicado " + d.id);
    ids.add(d.id);
    const clave = d.api + ":" + d.proveedor;
    assert.equal(claves.has(clave), false, "API/proveedor duplicado " + clave);
    claves.add(clave);
    assert.equal(d.id, d.proveedor + "-" + d.api);
    assert.equal(d.tipo, d.proveedor === "google" ? "google" : "aosp");
    assert.equal(d.cobertura.tipo, d.proveedor === "google" ? "sdk-oficial" : "stub-publico-aosp");
    assert.equal(d.cobertura.estado, d.proveedor === "google" ? "oficial" : "parcial");
    assert.match(d.fuente, /^(https:\/\/dl\.google\.com\/android\/repository\/|AOSP\/APKC tools\/androidjar)/);
    assert.match(d.licencia, /Google|Apache-2\.0/);
    assert.equal(d.capacidades.identificarPorHuella, "medida");
    assert.equal(d.capacidades.compilar, "no-medida");
    assert.equal(CATALOGO_SDK.porId(d.id), d);
    assert.equal(CATALOGO_SDK.porApi(d.api, d.proveedor), d);
  }
  // Las revisiones no declaradas no se inventan; las documentadas en el repo se conservan.
  for (const api of [27, 28, 29, 30]) {
    assert.equal(CATALOGO_SDK.porId("apkc-" + api).revision, "no-declarada");
  }
  assert.equal(CATALOGO_SDK.porId("apkc-31").revision, "apkc-web@6942b856");
  assert.equal(CATALOGO_SDK.porId("apkc-32").revision, "apkc-web@6942b856");
  assert.equal(CATALOGO_SDK.porId("apkc-33").revision, "apkc-web@3e7bddd");
  assert.equal(CATALOGO_SDK.porId("apkc-34").revision, "android-14.0.0_r75");
  // La fuente de Google es el ZIP oficial de esa revisión; la revisión coincide con la plataforma.
  for (const [clave, p] of Object.entries(PLATAFORMAS_SDK)) {
    const google = CATALOGO_SDK.porApi(Number(clave), "google");
    assert.ok(google, "falta Google para API " + clave);
    assert.equal(google.revision, p.paquete);
    assert.equal(google.fuente, "https://dl.google.com/android/repository/" + p.paquete);
  }
});

test("las plataformas y sus guías conservan el contrato anterior", () => {
  assert.deepEqual(Object.keys(PLATAFORMAS_SDK), ["27", "28", "29", "30", "31", "32", "33", "34", "35"]);
  assert.equal(PLATAFORMAS_SDK["34"].ruta, "/sdk/android.jar");
  assert.equal(PLATAFORMAS_SDK["34"].codename, "14");
  assert.equal(PLATAFORMAS_SDK["33"].ruta, "/sdk/android-33.jar");
  assert.equal(PLATAFORMAS_SDK["35"].paquete, "platform-35_r02.zip");
  assert.equal(PLATAFORMAS_SDK["27"].guia, GUIA_JAR_27);
  assert.equal(PLATAFORMAS_SDK["28"].guia, GUIA_JAR_28);
  assert.equal(PLATAFORMAS_SDK["31"].guia, GUIA_JAR_12);
  assert.equal(PLATAFORMAS_SDK["32"].guia, GUIA_JAR_12);
  assert.equal(PLATAFORMAS_SDK["33"].guia, undefined);
  assert.equal(CATALOGO_SDK.plataforma(34).ruta, "/sdk/android.jar");
  assert.equal(CATALOGO_SDK.plataforma(27).codename, "8.1");
  assert.equal(CATALOGO_SDK.plataforma("34").ruta, "/sdk/android.jar");
  assert.equal(CATALOGO_SDK.plataforma(99), null);
  assert.equal(CATALOGO_SDK.plataforma("34 "), null);
  assert.equal(CATALOGO_SDK.plataforma("0x22"), null);
  assert.equal(CATALOGO_SDK.rutaLegacy(CATALOGO_SDK.porId("google-34")), "/sdk/android.jar");
  assert.equal(CATALOGO_SDK.rutaLegacy(CATALOGO_SDK.porId("apkc-34")), "/sdk/android.jar");
  assert.equal(CATALOGO_SDK.rutaLegacy(CATALOGO_SDK.porId("google-33")), "/sdk/android-33.jar");
});

test("identificarPorHuella exige tamaño y SHA-256 exactos y no mezcla proveedor ni API", () => {
  const google34 = CATALOGO_SDK.porId("google-34");
  const apkc34 = CATALOGO_SDK.porId("apkc-34");
  assert.equal(google34.sha256 === apkc34.sha256, false);
  assert.equal(CATALOGO_SDK.identificarPorHuella({ bytes: google34.bytes, sha256: google34.sha256 }), google34);
  assert.equal(CATALOGO_SDK.identificarPorHuella({ bytes: apkc34.bytes, sha256: apkc34.sha256 }), apkc34);
  assert.equal(CATALOGO_SDK.identificarPorHuella({ bytes: google34.bytes, sha256: apkc34.sha256 }), null);
  assert.equal(CATALOGO_SDK.identificarPorHuella({ bytes: apkc34.bytes, sha256: google34.sha256 }), null);
  assert.equal(CATALOGO_SDK.identificarPorHuella({ bytes: google34.bytes + 1, sha256: google34.sha256 }), null);
  assert.equal(CATALOGO_SDK.candidatosPorTamano(google34.bytes).length, 1);
  assert.equal(CATALOGO_SDK.candidatosPorTamano(google34.bytes - 1).length, 0);
  assert.throws(() => CATALOGO_SDK.identificarPorHuella({ bytes: -1, sha256: google34.sha256 }), /bytes/);
  assert.throws(() => CATALOGO_SDK.identificarPorHuella({ bytes: 1, sha256: google34.sha256.toUpperCase() }), /sha256/);
  assert.throws(() => CATALOGO_SDK.identificarPorHuella({ bytes: 1, sha256: "x" }), /sha256/);
  assert.throws(() => CATALOGO_SDK.candidatosPorTamano(1.5), /bytes/);
});

test("el catálogo rechaza fichas duplicadas, inconsistentes o incompletas", () => {
  const base = {
    ...CATALOGO_SDK.porId("google-34"),
    cobertura: { ...CATALOGO_SDK.porId("google-34").cobertura },
    capacidades: { ...CATALOGO_SDK.porId("google-34").capacidades },
  };
  assert.doesNotThrow(() => crearCatalogoSdk({ descriptores: [base] }));
  assert.throws(() => crearCatalogoSdk({ descriptores: "no" }), /lista/);
  assert.throws(() => crearCatalogoSdk({ descriptores: [base, { ...base }] }), /duplicado/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [base, { ...base, id: "google-34-bis", sha256: "0".repeat(64) }],
  }), /Revisión duplicada/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [base, {
      ...base, id: "apkc-34", proveedor: "apkc", tipo: "aosp",
      cobertura: { ...base.cobertura, tipo: "stub-publico-aosp", estado: "parcial" },
    }],
  }), /Huella duplicada/, "dos proveedores no pueden compartir bytes y SHA-256");
  assert.throws(() => crearCatalogoSdk({
    descriptores: [{ ...base, id: "apkc-34", proveedor: "apkc", tipo: "google" }],
  }), /no puede marcarse/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [{ ...base, id: "apkc-34", proveedor: "apkc", tipo: "aosp", sha256: "A".repeat(64) }],
  }), /minúsculas/);
  assert.throws(() => crearCatalogoSdk({ descriptores: [{ ...base, bytes: 0 }] }), /bytes/);
  assert.throws(() => crearCatalogoSdk({ descriptores: [{ ...base, revision: "" }] }), /revision/);
  assert.throws(() => crearCatalogoSdk({ descriptores: [{ ...base, revision: "zip " }] }), /espacios/);
  assert.throws(() => crearCatalogoSdk({ descriptores: [{ ...base, revision: "a\0b" }] }), /espacios/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [{ ...base, cobertura: { ...base.cobertura, estado: "inventada" } }],
  }), /cobertura\.estado/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [{ ...base, capacidades: { identificarPorHuella: "medida", compilar: "si" } }],
  }), /capacidades\.compilar/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [{ ...base, capacidades: { compilar: "no-medida" } }],
  }), /identificarPorHuella/);
  assert.throws(() => crearCatalogoSdk({
    plataformas: { ...PLATAFORMAS_SDK, "99": { api: 99, codename: "x", ruta: "/sdk/android.jar", paquete: "platform-99.zip" } },
  }), /duplicada/);
});

test("migrarLegacy confirma ruta, API y huella sin confundir Google con el stub APKC", () => {
  const google34 = CATALOGO_SDK.porId("google-34");
  const apkc34 = CATALOGO_SDK.porId("apkc-34");
  const google33 = CATALOGO_SDK.porId("google-33");
  assert.deepEqual(CATALOGO_SDK.resolverRutaLegacy("/sdk/android.jar"), { api: 34, ruta: "/sdk/android.jar" });
  assert.deepEqual(CATALOGO_SDK.resolverRutaLegacy("/sdk/android-33.jar"), { api: 33, ruta: "/sdk/android-33.jar" });
  assert.equal(CATALOGO_SDK.resolverRutaLegacy("/sdk/android-34.jar"), null);
  assert.equal(CATALOGO_SDK.resolverRutaLegacy("/sdk/android-36.jar"), null);
  assert.equal(CATALOGO_SDK.resolverRutaLegacy("/sdk/otro.jar"), null);

  const g = CATALOGO_SDK.migrarLegacy({ ruta: "/sdk/android.jar", bytes: google34.bytes, sha256: google34.sha256 });
  assert.equal(g.ok, true);
  assert.equal(g.descriptor, google34);
  assert.equal(g.ruta, "/sdk/android.jar");
  assert.equal(g.rutaCanonica, "/sdk/catalogo/google/api-34/" + google34.sha256 + ".jar");
  const a = CATALOGO_SDK.migrarLegacy({ ruta: "/sdk/android.jar", bytes: apkc34.bytes, sha256: apkc34.sha256 });
  assert.equal(a.ok, true);
  assert.equal(a.descriptor, apkc34);
  assert.equal(a.rutaCanonica, "/sdk/catalogo/apkc/api-34/" + apkc34.sha256 + ".jar");
  assert.notEqual(g.rutaCanonica, a.rutaCanonica);

  const g33 = CATALOGO_SDK.migrarLegacy({ ruta: "/sdk/android-33.jar", bytes: google33.bytes, sha256: google33.sha256 });
  assert.equal(g33.ok, true);
  assert.equal(g33.descriptor, google33);
  assert.equal(CATALOGO_SDK.migrarLegacy({
    ruta: "/sdk/android-33.jar", bytes: google34.bytes, sha256: google34.sha256,
  }).ok, false, "un JAR de API 34 no migra en la ruta de API 33");
  assert.match(CATALOGO_SDK.migrarLegacy({
    ruta: "/sdk/android-33.jar", bytes: google34.bytes, sha256: google34.sha256,
  }).motivo, /API/);
  assert.equal(CATALOGO_SDK.migrarLegacy({
    ruta: "/sdk/android.jar", bytes: google34.bytes, sha256: "0".repeat(64),
  }).ok, false);
  assert.equal(CATALOGO_SDK.migrarLegacy({
    ruta: "/sdk/desconocida.jar", bytes: google34.bytes, sha256: google34.sha256,
  }).ok, false);
  assert.equal(CATALOGO_SDK.migrarLegacy({
    ruta: "/sdk/android.jar", bytes: -1, sha256: google34.sha256,
  }).ok, false);
  assert.equal(CATALOGO_SDK.migrarLegacy({}).ok, false);
});

test("seleccionar filtra por API, proveedor y revisión sin devolver una ficha ambigua", () => {
  assert.equal(CATALOGO_SDK.seleccionar({
    api: 34, proveedor: "google", revision: "platform-34-ext7_r03.zip",
  }), CATALOGO_SDK.porId("google-34"));
  assert.equal(CATALOGO_SDK.seleccionar({
    api: "34", proveedor: "apkc", revision: "android-14.0.0_r75",
  }), CATALOGO_SDK.porId("apkc-34"));
  assert.equal(CATALOGO_SDK.seleccionar({ api: 34 }), null, "dos proveedores no son una selección única");
  assert.equal(CATALOGO_SDK.seleccionar({ api: 34, proveedor: "apkc", revision: "otra" }), null);
  assert.equal(CATALOGO_SDK.seleccionar({ api: 99, proveedor: "google" }), null);
  assert.equal(CATALOGO_SDK.seleccionar({ api: "34 ", proveedor: "google" }), null);
  assert.equal(CATALOGO_SDK.seleccionar({ api: "0x22", proveedor: "google" }), null);
  assert.equal(CATALOGO_SDK.porApi(34).length, 2);
  assert.equal(CATALOGO_SDK.porApi(34)[0].proveedor, "google");
  assert.equal(CATALOGO_SDK.porApi(99).length, 0);
  assert.equal(CATALOGO_SDK.porApi("0x22").length, 0);
});

test("admite varias revisiones del mismo proveedor y API con id, revisión y huella distintas", () => {
  const base = CATALOGO_SDK.porId("google-34");
  const revisionB = {
    ...base,
    id: "google-34-r2",
    revision: "platform-34-ext8_r01.zip",
    bytes: base.bytes + 7,
    sha256: "b".repeat(64),
    fuente: "https://dl.google.com/android/repository/platform-34-ext8_r01.zip",
    cobertura: { ...base.cobertura },
    capacidades: { ...base.capacidades },
  };
  const multi = crearCatalogoSdk({ descriptores: [base, revisionB] });
  assert.equal(multi.porApi(34).length, 2);
  assert.equal(multi.porApi(34, "google"), null,
    "con dos revisiones del mismo proveedor no se elige una arbitrariamente");
  assert.equal(multi.seleccionar({ api: 34, proveedor: "google", revision: base.revision }),
    multi.porId(base.id));
  assert.equal(multi.seleccionar({ api: 34, proveedor: "google", revision: revisionB.revision }),
    multi.porId("google-34-r2"));
  assert.notEqual(multi.rutaCanonica(multi.porId(base.id)),
    multi.rutaCanonica(multi.porId("google-34-r2")));
  assert.equal(multi.rutaLegacy(multi.porId(base.id)), "/sdk/android.jar");
  assert.equal(multi.rutaLegacy(multi.porId("google-34-r2")), "/sdk/android.jar");
  assert.throws(() => crearCatalogoSdk({
    descriptores: [revisionB, { ...revisionB, id: "google-34-otra" }],
  }), /Revisión duplicada/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [revisionB, { ...revisionB, id: "google-34-otra", revision: "otra-revision" }],
  }), /Huella duplicada/);
  assert.throws(() => crearCatalogoSdk({
    descriptores: [revisionB, {
      ...revisionB, id: "google-34-otra", revision: "otra-revision", bytes: revisionB.bytes + 1,
    }],
  }), /Huella duplicada/, "el mismo SHA-256 no puede colisionar en la ruta canónica");
});

test("las listas del catálogo son inmutables", () => {
  assert.equal(Object.isFrozen(DESCRIPTORES_SDK), true);
  assert.equal(Object.isFrozen(CATALOGO_SDK.descriptores()), true);
  assert.equal(Object.isFrozen(CATALOGO_SDK.plataformas()), true);
  assert.equal(Object.isFrozen(CATALOGO_SDK.porApi(34)), true);
  for (const d of DESCRIPTORES_SDK) {
    assert.equal(Object.isFrozen(d), true);
    assert.equal(Object.isFrozen(d.cobertura), true);
    assert.equal(Object.isFrozen(d.capacidades), true);
  }
  assert.throws(() => { DESCRIPTORES_SDK.push({}); }, TypeError);
  assert.throws(() => { DESCRIPTORES_SDK[0].api = 1; }, TypeError);
});
