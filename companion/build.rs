fn main() {
    #[cfg(target_os = "windows")]
    {
        let mut resource = winres::WindowsResource::new();
        resource.set_icon("assets/icon.ico");
        resource.set("ProductName", "ezdit companion");
        resource.set("FileDescription", "Global mouse for ezdit");
        resource.set("CompanyName", "ezdit");
        resource.set("LegalCopyright", "MIT");
        resource
            .compile()
            .expect("compile the Windows icon and version resource");
    }

    println!("cargo:rerun-if-changed=assets/icon.ico");
}
