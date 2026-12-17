using System;
using System.Runtime.InteropServices;

namespace PhotoSuper.Setup
{
    // Use the Explorer picker with keyboard navigation and address bar.
    internal static class FolderPicker
    {
        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class OpenDialog { }

        [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint count, IntPtr filters);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr handler, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint flags);
            void GetOptions(out uint flags);
            void SetDefaultFolder(IShellItem item);
            void SetFolder(IShellItem item);
            void GetFolder(out IShellItem item);
            void GetCurrentSelection(out IShellItem item);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName(out IntPtr name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
            void GetResult(out IShellItem item);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem
        {
            void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
            void GetParent(out IShellItem item);
            void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        }

        internal static string Pick(IntPtr parent)
        {
            var dialog = (IFileDialog)new OpenDialog();
            IShellItem result = null;
            try
            {
                dialog.GetOptions(out var options);
                const uint folders = 0x20, filesystem = 0x40, existing = 0x800, noRecent = 0x02000000;
                dialog.SetOptions(options | folders | filesystem | existing | noRecent);
                dialog.SetTitle("选择位置，将在这里创建 PhotoSuper 文件夹");
                dialog.SetOkButtonLabel("选择此位置");
                int status = dialog.Show(parent);
                if (status == unchecked((int)0x800704C7)) return null;
                Marshal.ThrowExceptionForHR(status);
                dialog.GetResult(out result);
                result.GetDisplayName(0x80058000, out var path);
                return Installation.Destination(path);
            }
            finally
            {
                if (result != null) Marshal.ReleaseComObject(result);
                Marshal.ReleaseComObject(dialog);
            }
        }
    }
}
