// Banco Central do Brasil PIX BR Code (EMV QRCPS-MPM) generator with CRC16-CCITT checksum

function stripAccentsAndUpper(str: string, maxLen: number): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 .\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen) || "NA";
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function generatePixPayload(params: {
  pixKey: string;
  receiverName?: string;
  receiverCity?: string;
  amount?: number | null;
  txid?: string;
}): string {
  const key = String(params.pixKey || "").trim();
  if (!key) return "";

  const merchantName = stripAccentsAndUpper(params.receiverName || "ADMINISTRADOR", 25);
  const merchantCity = stripAccentsAndUpper(params.receiverCity || "SAO PAULO", 15);
  const txidClean =
    String(params.txid || "SISTEMA")
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 25) || "***";

  const mai = tlv("00", "br.gov.bcb.pix") + tlv("01", key);

  let body = "";
  body += tlv("00", "01"); // Payload Format Indicator
  body += tlv("26", mai); // Merchant Account Information
  body += tlv("52", "0000"); // Merchant Category Code
  body += tlv("53", "986"); // Transaction Currency (BRL)

  if (params.amount !== undefined && params.amount !== null && Number(params.amount) > 0) {
    body += tlv("54", Number(params.amount).toFixed(2));
  }

  body += tlv("58", "BR"); // Country Code
  body += tlv("59", merchantName);
  body += tlv("60", merchantCity);
  body += tlv("62", tlv("05", txidClean));
  body += "6304";

  return body + crc16Ccitt(body);
}
