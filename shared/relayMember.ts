export const isDesktopMember=(id:string)=>id==='doubao-desktop-local'||id.startsWith('doubao-desktop-local__pin_');


export const isClientMember=(id:string)=>/^(deskauto|deskcopy|botapi|botcopy)-[a-f0-9]{20}$/.test(id);
export const directDesktopOnly=(id:string)=>isDesktopMember(id)||isClientMember(id);
