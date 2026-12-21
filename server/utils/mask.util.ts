export const maskPhone = (phone?: string): string => {
  if (!phone) return "tu número registrado";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `+56 9 •••• ${digits.slice(-4)}`;
};

export const maskRut = (rut?: string): string => {
  if (!rut) return "***";
  const clean = rut.trim();
  return clean.length <= 4 ? "***" : `...${clean.slice(-4)}`;
};
