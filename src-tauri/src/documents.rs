use std::{io::Write,path::{Path,PathBuf}};
pub const MAX_BYTES:usize=32*1024*1024;
pub fn validate(format:&str,bytes:&[u8])->Result<(),String>{
    let valid=match format{"pdf"=>bytes.starts_with(b"%PDF-"),"png"=>bytes.starts_with(b"\x89PNG\r\n\x1a\n"),_=>false};
    if !valid||bytes.len()<12||bytes.len()>MAX_BYTES{return Err("Format de document invalide ou fichier trop volumineux.".into());}Ok(())
}
pub fn target(path:&Path,format:&str)->Result<PathBuf,String>{
    if !matches!(format,"pdf"|"png"){return Err("Format inconnu.".into());}
    match path.extension().and_then(|v|v.to_str()){
        None=>Ok(path.with_extension(format)),
        Some(ext) if ext.eq_ignore_ascii_case(format)=>Ok(path.to_owned()),
        _=>Err(format!("Le fichier doit porter l’extension .{format}.")),
    }
}
pub fn save(path:&Path,format:&str,bytes:&[u8])->Result<PathBuf,String>{
    validate(format,bytes)?;
    let path=target(path,format)?;
    let parent=path.parent().filter(|p|!p.as_os_str().is_empty()).ok_or("Destination invalide.")?;
    let mut tmp=tempfile::NamedTempFile::new_in(parent).map_err(|e|e.to_string())?;
    tmp.write_all(bytes).and_then(|_|tmp.as_file().sync_all()).map_err(|e|e.to_string())?;
    tmp.persist_noclobber(&path).map_err(|e|if e.error.kind()==std::io::ErrorKind::AlreadyExists{"Ce fichier existe déjà. Choisis un autre nom.".into()}else{e.error.to_string()})?;
    Ok(path)
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn documents_never_overwrite(){
        let d=tempfile::tempdir().unwrap();let p=d.path().join("plan");
        let bytes=b"%PDF-1.7\nexample";
        let result=save(&p,"pdf",bytes).unwrap();
        assert_eq!(result,p.with_extension("pdf"));assert_eq!(std::fs::read(&result).unwrap(),bytes);
        assert!(save(&p,"pdf",b"%PDF-1.7\nsecond").is_err());
        assert_eq!(std::fs::read(&result).unwrap(),bytes);
        assert!(save(&p.with_extension("png"),"pdf",bytes).is_err());
        assert!(save(&p,"png",bytes).is_err());
    }
}
