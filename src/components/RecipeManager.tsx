"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Recipe={id:string;menu_code:string;ingredient_id:string;quantity_per_unit:number};
type MenuComponent={id:string;package_code:string;component_code:string;quantity:number};
type Ingredient={id:string;name:string;unit:string};
type Menu={code:string;name:string;type:string;active:boolean};

export default function RecipeManager() {
  const [recipes,setRecipes]=useState<Recipe[]>([]);
  const [components,setComponents]=useState<MenuComponent[]>([]);
  const [ingredients,setIngredients]=useState<Ingredient[]>([]);
  const [menus,setMenus]=useState<Menu[]>([]);
  const [menuCode,setMenuCode]=useState("");
  const [componentCode,setComponentCode]=useState("");
  const [kind,setKind]=useState<"recipe"|"package">("recipe");
  const [ingredientId,setIngredientId]=useState("");
  const [quantity,setQuantity]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");

  const token=useCallback(async()=>{
    const supabase=getBrowserSupabase();
    const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
    if(!session) throw new Error("Sesi penjual tidak ditemukan.");
    return session.access_token;
  },[]);
  const load=useCallback(async()=>{
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/recipes",{cache:"no-store",headers:{Authorization:`Bearer ${accessToken}`}});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Resep tidak dapat dimuat.");
      setRecipes(data.recipes||[]);setComponents(data.components||[]);setIngredients(data.ingredients||[]);setMenus(data.menus||[]);
      setIngredientId(current=>current||data.ingredients?.[0]?.id||"");
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Resep tidak dapat dimuat.");
    } finally {setLoading(false);}
  },[token]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);
  const selectableMenus=menus.filter(menu=>kind==="package"?menu.type==="paket":menu.type==="satuan");
  const selectedMenuCode=selectableMenus.some(menu=>menu.code===menuCode)?menuCode:selectableMenus[0]?.code||"";
  const selectableComponents=menus.filter(menu=>menu.code!==selectedMenuCode);
  const selectedComponentCode=selectableComponents.some(menu=>menu.code===componentCode)?componentCode:selectableComponents[0]?.code||"";

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setError("");setMessage("");
    try {
      const accessToken=await token();
      const body=kind==="recipe"
        ?{menu_code:selectedMenuCode,ingredient_id:ingredientId,quantity_per_unit:Number(quantity)}
        :{package_code:selectedMenuCode,component_code:selectedComponentCode,quantity:Number(quantity)};
      const response=await fetch("/api/workflow/recipes",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${accessToken}`},body:JSON.stringify(body)});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Resep tidak dapat disimpan.");
      setMessage("Komposisi resep tersimpan.");setQuantity("");await load();
    } catch(caught) {setError(caught instanceof Error?caught.message:"Resep tidak dapat disimpan.");}
    finally {setBusy(false);}
  }

  async function remove(id:string,isComponent=false) {
    setBusy(true);setError("");setMessage("");
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/recipes",{method:"DELETE",headers:{"Content-Type":"application/json",Authorization:`Bearer ${accessToken}`},body:JSON.stringify(isComponent?{component_id:id}:{recipe_id:id})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Resep tidak dapat dihapus.");
      if(isComponent) setComponents(current=>current.filter(component=>component.id!==id));
      else setRecipes(current=>current.filter(recipe=>recipe.id!==id));
    } catch(caught) {setError(caught instanceof Error?caught.message:"Resep tidak dapat dihapus.");}
    finally {setBusy(false);}
  }

  const ingredientById=new Map(ingredients.map(item=>[item.id,item]));
  const menuByCode=new Map(menus.map(item=>[item.code,item.name]));
  return <section className="p-8">
    <div className="mb-6"><h2 className="text-lg font-bold">Resep dan Bahan</h2><p className="text-sm text-slate-500">Masukkan kebutuhan bahan untuk satu unit menu. Agen menghitung totalnya secara deterministik.</p></div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message&&<p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <form onSubmit={save} className="mb-6 grid gap-3 rounded-xl border bg-white p-5 md:grid-cols-[1fr_1.2fr_1.3fr_1fr_auto]">
      <label className="text-xs font-semibold">Jenis komposisi<select className="mt-1 w-full rounded-lg border p-2 text-sm" value={kind} onChange={event=>setKind(event.target.value as "recipe"|"package")}><option value="recipe">Bahan resep</option><option value="package">Komponen paket</option></select></label>
      <label className="text-xs font-semibold">{kind==="package"?"Menu paket":"Menu"}<select required disabled={!selectableMenus.length} className="mt-1 w-full rounded-lg border p-2 text-sm" value={selectedMenuCode} onChange={event=>setMenuCode(event.target.value)}>{selectableMenus.map(menu=><option key={menu.code} value={menu.code}>{menu.name}</option>)}</select></label>
      {kind==="recipe"
        ? <label className="text-xs font-semibold">Bahan<select required className="mt-1 w-full rounded-lg border p-2 text-sm" value={ingredientId} onChange={event=>setIngredientId(event.target.value)}><option value="" disabled>Pilih bahan</option>{ingredients.map(item=><option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</select></label>
        : <label className="text-xs font-semibold">Menu komponen<select required disabled={!selectableComponents.length} className="mt-1 w-full rounded-lg border p-2 text-sm" value={selectedComponentCode} onChange={event=>setComponentCode(event.target.value)}>{selectableComponents.map(menu=><option key={menu.code} value={menu.code}>{menu.name}</option>)}</select></label>}
      <label className="text-xs font-semibold">{kind==="package"?"Jumlah komponen":"Jumlah per unit"}<input required min="0.000001" step="any" type="number" className="mt-1 w-full rounded-lg border p-2 text-sm" value={quantity} onChange={event=>setQuantity(event.target.value)} placeholder="mis. 250 atau 2" /></label>
      <button disabled={busy||loading||!selectableMenus.length||(kind==="recipe"&&!ingredients.length)||(kind==="package"&&!selectableComponents.length)} className="self-end rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Simpan</button>
    </form>
    <div className="rounded-xl border bg-white">
      <div className="border-b p-5"><h3 className="font-bold">Komposisi tersimpan</h3></div>
      {loading?<p className="p-5 text-sm text-slate-500">Memuat resep...</p>:recipes.length===0?<p className="p-5 text-sm text-slate-500">Belum ada resep. Perhitungan bahan akan menandai menu tanpa resep.</p>:
        <div className="divide-y">{recipes.map(recipe=><div key={recipe.id} className="flex items-center justify-between gap-3 p-4 text-sm"><div><b>{menuByCode.get(recipe.menu_code)||recipe.menu_code}</b><p className="text-slate-500">{ingredientById.get(recipe.ingredient_id)?.name||"Bahan tidak ditemukan"} · {recipe.quantity_per_unit} {ingredientById.get(recipe.ingredient_id)?.unit||""} per unit</p></div><button disabled={busy} onClick={()=>void remove(recipe.id)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50">Hapus</button></div>)}</div>}
      {components.length>0&&<div className="divide-y border-t">{components.map(component=><div key={component.id} className="flex items-center justify-between gap-3 p-4 text-sm"><div><b>{menuByCode.get(component.package_code)||component.package_code} · paket</b><p className="text-slate-500">{component.quantity} × {menuByCode.get(component.component_code)||component.component_code}</p></div><button disabled={busy} onClick={()=>void remove(component.id,true)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50">Hapus</button></div>)}</div>}
    </div>
  </section>;
}
