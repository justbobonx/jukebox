//group sidebar, needs jQuery and jukedb.js, keep the copy in each app identical
//the page has an empty <div id='lib_side'></div>, sidebar.css styles it, side_init( opts ) fills it
//opts: prefix, get_db(), get_filter(), on_change(), and optional on_context( node, mode, evt ), cmp_name( a, b )

var SIDE_MIN_W = 140;	//sidebar width limits, in pixels
var SIDE_DEF_W = 220;
var SIDE_MAX_W = 480;
var SIDE_OFF_W = 22;	//width when the sidebar is collapsed
var SIDE_MODES = [ "folder", "artist", "album", "year", "genre" ];
var YEAR_INT_SQL = "CASE WHEN CAST(substr(trim(s.year),1,4) AS INTEGER) BETWEEN 1000 AND 9999 THEN CAST(substr(trim(s.year),1,4) AS INTEGER) ELSE NULL END";
var SIDE_HTML = "<div id='lib_side_top'>"
	+"<div id='lib_side_row'>"
	+"<span id='lib_side_toggle' class='no_select' title='hide groups'>&#171;</span>"
	+"<select id='lib_side_mode'>"
	+"<option value='folder'>Folder</option>"
	+"<option value='artist'>Artist</option>"
	+"<option value='album'>Album</option>"
	+"<option value='year'>Year</option>"
	+"<option value='genre'>Genre</option>"
	+"</select>"
	+"<label id='lib_side_empty_lab' class='no_select' title='show empty groups'><input id='lib_side_empty' type='checkbox' /> empty</label>"
	+"</div>"
	+"<span class='lib_clear_wrap' id='lib_side_filt_wrap'><input id='lib_side_filt' type='text' placeholder='filter groups' /><span id='lib_side_filt_clear' class='lib_clear no_select' title='clear'>&times;</span></span>"
	+"</div>"
	+"<div id='lib_side_tree' class='no_select'></div>"
	+"<div id='lib_side_drag'></div>";

var side_opts = null;
var side_mode = "folder";
var side_nodes = [];
var side_by = Object.create(null);
var side_sel = [];
var side_sel_by = Object.create(null);
var side_open = Object.create(null);
var side_open_by = Object.create(null);
var side_cnt_key = "";
var side_w = SIDE_DEF_W;
var side_off = false;
var side_anchor = "";
var side_drag = null;
var side_empty = false;	//when true, zero-count groups stay in the tree

//start the sidebar in the empty #lib_side div
//prefix is the localStorage key for the saved settings, the picked groups use prefix+"_sel"
//get_db returns the open db, get_filter returns the list filter { where, params } the counts follow
//on_change is called after the picked groups change, the app resets its page and redraws its list
//on_context, when given, gets the right-clicked node, the mode and the event
//cmp_name compares two folder names for the tree order
function side_init( opts )
{
	side_opts = opts;
	side_load_pref();
	$("#lib_side").html( SIDE_HTML );
	$("#lib_side_mode").val( side_mode );
	$("#lib_side_empty").prop( "checked", side_empty );
	if( side_sel_by[side_mode] ){  side_sel = side_sel_by[side_mode].slice();  }
	if( side_open_by[side_mode] ){  side_open = side_open_by[side_mode];  }
	side_place();
	side_bind();
}

function side_load_pref()
{
	try{
		var r = JSON.parse( localStorage.getItem( side_opts.prefix ) );
		if( r ){
			if( isFinite( r.w ) ){  side_w = Number( r.w );  }
			if( r.off ){  side_off = true;  }
			if( r.empty ){  side_empty = true;  }
		}
	}catch( ex ){}
	try{
		var s = JSON.parse( localStorage.getItem( side_opts.prefix+"_sel" ) );
		if( s && s.mode ){  side_mode = s.mode;  }
		if( s && s.by && typeof s.by=="object" ){
			var m, v;
			for( m in s.by ){
				v = s.by[m];
				if( v && v.constructor==Array ){  side_sel_by[m] = v.slice();  }
			}
		}
	}catch( ex ){}
	if( SIDE_MODES.indexOf( side_mode )<0 ){  side_mode = "folder";  }
}

function side_save_pref()
{
	try{  localStorage.setItem( side_opts.prefix, JSON.stringify( { w: side_w, off: side_off, empty: side_empty } ) );  }catch( ex ){}
	try{  localStorage.setItem( side_opts.prefix+"_sel", JSON.stringify( { mode: side_mode, by: side_sel_by } ) );  }catch( ex ){}
}

//text safe for html
function side_esc( s )
{
	return String(s).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ).replace( />/g, "&gt;" ).replace( /"/g, "&quot;" ).replace( /'/g, "&#39;" );
}

//thousands grouped with commas
function side_fmt_count( n )
{
	var s = String( Math.floor( Number( n ) || 0 ) );
	var out = "";
	var i;
	for( i=0; i<s.length; i++ ){
		if( i>0 && (s.length-i)%3==0 ){  out += ",";  }
		out += s.charAt( i );
	}
	return out;
}

//folder name order, the app can give its own compare
function side_cmp_name( a, b )
{
	if( side_opts.cmp_name ){  return side_opts.cmp_name( a, b );  }
	a = String( a ).toLowerCase();
	b = String( b ).toLowerCase();
	return a<b ? -1 : (a>b ? 1 : 0);
}

//counts are rebuilt on the next draw, call when songs or the filter change
function side_invalidate()
{
	side_cnt_key = "";
}

function side_sync_clear()
{
	$("#lib_side_filt_wrap").toggleClass( "lib_clear_on", $.trim( $("#lib_side_filt").val() )!="" );
}

function side_place()
{
	var maxw = Math.max( SIDE_MIN_W, $(window).width()-220 );
	if( maxw>SIDE_MAX_W ){  maxw = SIDE_MAX_W;  }
	if( side_w<SIDE_MIN_W ){  side_w = SIDE_MIN_W;  }
	if( side_w>maxw ){  side_w = maxw;  }
	var el = $("#lib_side");
	if( side_off ){
		el.addClass( "lib_side_off" ).css( "width", SIDE_OFF_W+"px" );
		$("#lib_side_toggle").html( "&#187;" ).attr( "title", "show groups" );
	}else{
		el.removeClass( "lib_side_off" ).css( "width", side_w+"px" );
		$("#lib_side_toggle").html( "&#171;" ).attr( "title", "hide groups" );
	}
}

function side_group_where()
{
	var out = { sql: "", params: [] };
	if( side_sel.length==0 ){  return out;  }
	var parts = [];
	var skip = Object.create(null);
	var i, n, p, k, a, b, y0, y1;
	for( i=0; i<side_sel.length; i++ ){
		n = side_by[side_sel[i]];
		if( !n || n.key=="all" ){  continue;  }
		p = n.parent;
		while( p ){
			if( side_sel.indexOf( p )>=0 ){  skip[n.key] = true;  break;  }
			p = side_by[p] ? side_by[p].parent : "";
		}
	}
	for( i=0; i<side_sel.length; i++ ){
		n = side_by[side_sel[i]];
		if( !n || n.key=="all" || skip[n.key] ){  continue;  }
		k = n.key;
		if( k.indexOf("f:")==0 ){
			a = k.substring( 2 );
			if( a==="" ){
				parts.push( "vf.path=''" );
			}else{
				parts.push( "(vf.path=? OR substr(vf.path,1,?)=?)" );
				out.params.push( a, a.length+1, a+"/" );
			}
		}else
		if( k.indexOf("ar:")==0 ){
			a = k.substring( 3 );
			b = k.substring( 3 ).split( "\t" );
			//artist parent or artist+album
			if( k.indexOf("\t")<0 ){
				parts.push( "LOWER(COALESCE(s.artist,''))=?" );
				out.params.push( a );
			}else{
				parts.push( "(LOWER(COALESCE(s.artist,''))=? AND LOWER(COALESCE(s.album,''))=?)" );
				out.params.push( b[0], b[1] );
			}
		}else
		if( k.indexOf("al:")==0 ){
			parts.push( "LOWER(COALESCE(s.album,''))=?" );
			out.params.push( k.substring( 3 ) );
		}else
		if( k.indexOf("ge:")==0 ){
			if( k.indexOf("\t")<0 ){
				parts.push( "LOWER(COALESCE(s.genre,''))=?" );
				out.params.push( k.substring( 3 ) );
			}else{
				b = k.substring( 3 ).split( "\t" );
				parts.push( "(LOWER(COALESCE(s.genre,''))=? AND LOWER(COALESCE(s.artist,''))=?)" );
				out.params.push( b[0], b[1] );
			}
		}else
		if( k.indexOf("yd:")==0 ){
			y0 = parseInt( k.substring( 3 ), 10 );
			y1 = y0+9;
			parts.push( "(("+YEAR_INT_SQL+")>=? AND ("+YEAR_INT_SQL+")<=?)" );
			out.params.push( y0, y1 );
		}else
		if( k.indexOf("yr:")==0 ){
			parts.push( "("+YEAR_INT_SQL+")=?" );
			out.params.push( parseInt( k.substring( 3 ), 10 ) );
		}else
		if( k=="yn:" ){
			parts.push( "("+YEAR_INT_SQL+") IS NULL" );
		}
	}
	if( parts.length>0 ){  out.sql = parts.join( " OR " );  }
	return out;
}

function side_keep_sel()
{
	var keep = [];
	var i, k;
	for( i=0; i<side_sel.length; i++ ){
		k = side_sel[i];
		if( k!="all" && side_by[k] ){  keep.push( k );  }
	}
	side_sel = keep;
	side_sel_by[side_mode] = keep.slice();
	side_save_pref();
}

function side_included( key )
{
	var n = side_by[key];
	var p;
	if( !n ){  return false;  }
	p = n.parent;
	while( p ){
		if( side_sel.indexOf( p )>=0 ){  return true;  }
		p = side_by[p] ? side_by[p].parent : "";
	}
	return false;
}

function side_build()
{
	var db = side_opts.get_db();
	if( !db ){  return;  }
	var q = side_opts.get_filter();
	var from = " songs s JOIN vis_folders vf ON vf.id=s.folder_id ";
	var key = side_mode+"\t"+q.where+"\t"+q.params.join("\t");
	if( key==side_cnt_key && side_nodes.length>0 ){  return;  }
	side_cnt_key = key;
	side_nodes = [];
	side_by = Object.create(null);
	var tot = jdb_rows( db, "SELECT count(*) AS n FROM"+from+"WHERE "+q.where, q.params )[0].n || 0;
	var q0 = { where: "s.missing=0", params: [] };
	
	function add( k, label, level, parent )
	{
		var n = { key: k, label: label, level: level, parent: parent || "", kids: [], n: 0, hid: false, fid: 0, path: "" };
		side_nodes.push( n );
		side_by[k] = n;
		if( parent && side_by[parent] ){  side_by[parent].kids.push( k );  }
		return n;
	}
	function none_lab( v )
	{
		return (v==null || v==="") ? "(none)" : v;
	}
	
	var all = add( "all", "All", 0, "" );
	all.n = tot;
	var rows, crows, i, r, p, n, a, b, k, lab, y, d, cmap, sl, par, lvl;
	
	if( side_mode=="folder" ){
		rows = jdb_rows( db, "SELECT id, path, hidden FROM folders" );
		crows = jdb_rows( db, "SELECT vf.path AS p, count(*) AS n FROM"+from+"WHERE "+q.where+" GROUP BY vf.path", q.params );
		function side_folder_node( path )
		{
			var key = "f:"+path;
			if( side_by[key] ){  return side_by[key];  }
			var sl, par, lvl, lab, node;
			if( path==="" ){
				node = add( key, "(root)", 1, "all" );
				node.path = "";
				return node;
			}
			sl = path.lastIndexOf( "/" );
			if( sl<0 ){
				par = "all";
				lvl = 1;
				lab = path;
			}else{
				node = side_folder_node( path.substring( 0, sl ) );
				par = node.key;
				lvl = node.level+1;
				lab = path.substring( sl+1 );
			}
			node = add( key, lab, lvl, par );
			node.path = path;
			return node;
		}
		for( i=0; i<rows.length; i++ ){
			r = rows[i];
			n = side_folder_node( r.path==null ? "" : String( r.path ) );
			n.fid = r.id;
			n.hid = !!r.hidden;
		}
		//song folders the folders table missed, and any missing parents
		for( i=0; i<crows.length; i++ ){
			side_folder_node( crows[i].p==null ? "" : String( crows[i].p ) );
		}
		for( i=0; i<side_nodes.length; i++ ){
			n = side_nodes[i];
			if( n.key.indexOf("f:")!=0 || n.hid ){  continue;  }
			p = n.path;
			while( p ){
				sl = p.lastIndexOf( "/" );
				p = sl<0 ? "" : p.substring( 0, sl );
				if( p && side_by["f:"+p] && side_by["f:"+p].hid ){  n.hid = true;  break;  }
				if( !p ){  break;  }
			}
		}
		for( i=0; i<crows.length; i++ ){
			a = crows[i].p==null ? "" : String( crows[i].p );
			b = crows[i].n;
			while( true ){
				k = "f:"+a;
				if( side_by[k] && !side_by[k].hid ){  side_by[k].n += b;  }
				if( a==="" ){  break;  }
				sl = a.lastIndexOf( "/" );
				if( sl<0 ){  break;  }
				a = a.substring( 0, sl );
			}
		}
		//parents first, siblings in Explorer order, (root) last under All
		function side_order_from( node, out )
		{
			node.kids.sort( function( ka, kb )
			{
				var na = side_by[ka];
				var nb = side_by[kb];
				var ra = (na && na.path==="") ? 1 : 0;
				var rb = (nb && nb.path==="") ? 1 : 0;
				if( ra!=rb ){  return ra-rb;  }
				return side_cmp_name( na ? na.label : ka, nb ? nb.label : kb );
			});
			var i, ch;
			for( i=0; i<node.kids.length; i++ ){
				ch = side_by[node.kids[i]];
				if( !ch ){  continue;  }
				out.push( ch );
				side_order_from( ch, out );
			}
		}
		var ordered = [ all ];
		side_order_from( all, ordered );
		side_nodes = ordered;
	}else
	if( side_mode=="artist" ){
		rows = jdb_rows( db, "SELECT LOWER(COALESCE(s.artist,'')) AS a, LOWER(COALESCE(s.album,'')) AS b, MIN(s.artist) AS an, MIN(s.album) AS bn FROM"+from+"WHERE "+q0.where+" GROUP BY a, b ORDER BY CASE WHEN a='' THEN 1 ELSE 0 END, a, CASE WHEN b='' THEN 1 ELSE 0 END, b", q0.params );
		crows = jdb_rows( db, "SELECT LOWER(COALESCE(s.artist,'')) AS a, LOWER(COALESCE(s.album,'')) AS b, count(*) AS n FROM"+from+"WHERE "+q.where+" GROUP BY a, b", q.params );
		cmap = Object.create(null);
		for( i=0; i<crows.length; i++ ){  cmap[crows[i].a+"\t"+crows[i].b] = crows[i].n;  }
		var amap = Object.create(null);
		for( i=0; i<rows.length; i++ ){
			r = rows[i];
			if( !amap[r.a] ){
				n = add( "ar:"+r.a, none_lab( r.an ), 1, "all" );
				amap[r.a] = n;
			}
			n = add( "ar:"+r.a+"\t"+r.b, none_lab( r.bn ), 2, "ar:"+r.a );
			n.n = cmap[r.a+"\t"+r.b] || 0;
			amap[r.a].n += n.n;
		}
	}else
	if( side_mode=="album" ){
		rows = jdb_rows( db, "SELECT LOWER(COALESCE(s.album,'')) AS a, MIN(s.album) AS an FROM"+from+"WHERE "+q0.where+" GROUP BY a ORDER BY CASE WHEN a='' THEN 1 ELSE 0 END, a", q0.params );
		crows = jdb_rows( db, "SELECT LOWER(COALESCE(s.album,'')) AS a, count(*) AS n FROM"+from+"WHERE "+q.where+" GROUP BY a", q.params );
		cmap = Object.create(null);
		for( i=0; i<crows.length; i++ ){  cmap[crows[i].a] = crows[i].n;  }
		for( i=0; i<rows.length; i++ ){
			n = add( "al:"+rows[i].a, none_lab( rows[i].an ), 1, "all" );
			n.n = cmap[rows[i].a] || 0;
		}
	}else
	if( side_mode=="year" ){
		rows = jdb_rows( db, "SELECT ("+YEAR_INT_SQL+") AS y FROM"+from+"WHERE "+q0.where+" GROUP BY y", q0.params );
		crows = jdb_rows( db, "SELECT ("+YEAR_INT_SQL+") AS y, count(*) AS n FROM"+from+"WHERE "+q.where+" GROUP BY y", q.params );
		cmap = Object.create(null);
		var none_n = 0;
		for( i=0; i<crows.length; i++ ){
			if( crows[i].y==null ){  none_n = crows[i].n;  }
			else{  cmap[String( crows[i].y )] = crows[i].n;  }
		}
		var decs = [];
		var dmap = Object.create(null);
		var has_none = false;
		for( i=0; i<rows.length; i++ ){
			y = rows[i].y;
			if( y==null ){  has_none = true;  continue;  }
			d = Math.floor( y/10 )*10;
			if( !dmap[d] ){  dmap[d] = [];  decs.push( d );  }
			dmap[d].push( y );
		}
		decs.sort( function( x, y ){  return y-x;  } );
		for( i=0; i<decs.length; i++ ){
			d = decs[i];
			n = add( "yd:"+d, String( d )+"s", 1, "all" );
			dmap[d].sort( function( x, y ){  return y-x;  } );
			for( a=0; a<dmap[d].length; a++ ){
				y = dmap[d][a];
				p = add( "yr:"+y, String( y ), 2, "yd:"+d );
				p.n = cmap[String( y )] || 0;
				n.n += p.n;
			}
		}
		if( has_none ){
			n = add( "yn:", "(none)", 1, "all" );
			n.n = none_n;
		}
	}else
	if( side_mode=="genre" ){
		rows = jdb_rows( db, "SELECT LOWER(COALESCE(s.genre,'')) AS a, LOWER(COALESCE(s.artist,'')) AS b, MIN(s.genre) AS an, MIN(s.artist) AS bn FROM"+from+"WHERE "+q0.where+" GROUP BY a, b ORDER BY CASE WHEN a='' THEN 1 ELSE 0 END, a, CASE WHEN b='' THEN 1 ELSE 0 END, b", q0.params );
		crows = jdb_rows( db, "SELECT LOWER(COALESCE(s.genre,'')) AS a, LOWER(COALESCE(s.artist,'')) AS b, count(*) AS n FROM"+from+"WHERE "+q.where+" GROUP BY a, b", q.params );
		cmap = Object.create(null);
		for( i=0; i<crows.length; i++ ){  cmap[crows[i].a+"\t"+crows[i].b] = crows[i].n;  }
		var gmap = Object.create(null);
		for( i=0; i<rows.length; i++ ){
			r = rows[i];
			if( !gmap[r.a] ){
				n = add( "ge:"+r.a, none_lab( r.an ), 1, "all" );
				gmap[r.a] = n;
			}
			n = add( "ge:"+r.a+"\t"+r.b, none_lab( r.bn ), 2, "ge:"+r.a );
			n.n = cmap[r.a+"\t"+r.b] || 0;
			gmap[r.a].n += n.n;
		}
	}
	
	if( !side_open["all"] && side_open["all"]!==false ){  side_open["all"] = true;  }
	side_keep_sel();
	//open ancestors of the current selection
	for( i=0; i<side_sel.length; i++ ){
		p = side_sel[i];
		while( p && side_by[p] ){
			side_open[p] = true;
			p = side_by[p].parent;
		}
	}
}

function side_draw()
{
	var vis = side_visible_ix();
	var filt = $.trim( $("#lib_side_filt").val() )!="";
	var htmls = "";
	var i, j, n, on, inc, cls, tog, pad;
	for( j=0; j<vis.length; j++ ){
		i = vis[j];
		n = side_nodes[i];
		on = (n.key=="all") ? (side_sel.length==0) : (side_sel.indexOf( n.key )>=0);
		inc = !on && n.key!="all" && side_included( n.key );
		cls = "lib_sn";
		if( on ){  cls += " lib_sn_on";  }
		else
		if( inc ){  cls += " lib_sn_inc";  }
		if( n.n==0 ){  cls += " lib_sn_zero";  }
		if( n.hid ){  cls += " lib_sn_hid";  }
		if( n.kids.length>0 ){
			tog = (filt || side_open[n.key]) ? "&#9662;" : "&#9656;";
		}else{
			tog = "";
		}
		pad = 4 + n.level*12;
		htmls += "<div class='"+cls+"' data-i='"+i+"' style='padding-left:"+pad+"px;' title='"+side_esc( n.label )+"'>"
			+"<span class='lib_sn_tog'>"+tog+"</span>"
			+"<span class='lib_sn_lab'>"+side_esc( n.label )+"</span>"
			+"<span class='lib_sn_n'>"+side_fmt_count( n.n )+"</span>"
			+"</div>";
	}
	$("#lib_side_tree").html( htmls );
}

function side_refresh()
{
	if( !side_opts.get_db() ){  return;  }
	side_build();
	side_draw();
}

function side_set_sel( keys )
{
	side_sel = keys.slice();
	side_sel_by[side_mode] = side_sel.slice();
	side_anchor = keys.length ? keys[keys.length-1] : "";
	side_save_pref();
	side_draw();
	side_opts.on_change();
}

function side_visible_ix()
{
	var out = [];
	var filt = $.trim( $("#lib_side_filt").val() ).toLowerCase();
	var show = Object.create(null);
	var keep = Object.create(null);
	var i, n, p, ok;
	if( filt ){
		for( i=0; i<side_nodes.length; i++ ){
			n = side_nodes[i];
			if( n.key!="all" && n.label.toLowerCase().indexOf( filt )>=0 ){
				show[n.key] = true;
				p = n.parent;
				while( p ){
					show[p] = true;
					p = side_by[p] ? side_by[p].parent : "";
				}
			}
		}
		show["all"] = true;
	}
	for( i=0; i<side_nodes.length; i++ ){
		n = side_nodes[i];
		if( filt && !show[n.key] ){  continue;  }
		if( n.key!="all" && n.n==0 && !side_empty && side_sel.indexOf( n.key )<0 ){  continue;  }
		keep[n.key] = true;
		p = n.parent;
		while( p ){
			keep[p] = true;
			p = side_by[p] ? side_by[p].parent : "";
		}
	}
	keep["all"] = true;
	for( i=0; i<side_nodes.length; i++ ){
		n = side_nodes[i];
		if( !keep[n.key] ){  continue;  }
		p = n.parent;
		ok = true;
		while( p ){
			if( filt ){
				if( !keep[p] ){  ok = false;  break;  }
			}else
			if( !side_open[p] ){  ok = false;  break;  }
			p = side_by[p] ? side_by[p].parent : "";
		}
		if( ok ){  out.push( i );  }
	}
	return out;
}

function side_bind()
{
	$("#lib_side_toggle").on("click", function()
	{
		side_off = !side_off;
		side_place();
		side_save_pref();
	});
	
	$("#lib_side_mode").on("change", function()
	{
		side_open_by[side_mode] = side_open;
		side_sel_by[side_mode] = side_sel.slice();
		side_mode = $(this).val();
		if( SIDE_MODES.indexOf( side_mode )<0 ){  side_mode = "folder";  }
		side_sel = side_sel_by[side_mode] ? side_sel_by[side_mode].slice() : [];
		side_open = side_open_by[side_mode] ? side_open_by[side_mode] : Object.create(null);
		side_cnt_key = "";
		side_anchor = "";
		side_save_pref();
		side_refresh();
		side_opts.on_change();
	});
	
	$("#lib_side_empty").on("change", function()
	{
		side_empty = $(this).prop("checked");
		side_save_pref();
		side_draw();
	});
	
	$("#lib_side_filt").on("input", function()
	{
		side_sync_clear();
		side_draw();
	});
	
	$("#lib_side_filt_clear").on("click", function()
	{
		$("#lib_side_filt").val( "" );
		side_sync_clear();
		side_draw();
	});
	
	$("#lib_side_tree").on("click", ".lib_sn_tog", function(evt)
	{
		evt.preventDefault();
		evt.stopPropagation();
		var n = side_nodes[ $(this).closest(".lib_sn").data("i") ];
		if( !n || n.kids.length==0 ){  return;  }
		side_open[n.key] = !side_open[n.key];
		side_open_by[side_mode] = side_open;
		side_draw();
	});
	
	$("#lib_side_tree").on("click", ".lib_sn", function(evt)
	{
		if( $(evt.target).hasClass("lib_sn_tog") ){  return;  }
		var i = parseInt( $(this).data("i"), 10 );
		var n = side_nodes[i];
		if( !n ){  return;  }
		if( n.key=="all" ){
			side_set_sel( [] );
			return;
		}
		if( evt.shiftKey && side_anchor && side_by[side_anchor] && side_by[side_anchor].parent==n.parent ){
			var vis = side_visible_ix();
			var keys = [];
			var a = -1, b = -1, j, ix;
			for( j=0; j<vis.length; j++ ){
				ix = vis[j];
				if( side_nodes[ix].key==side_anchor ){  a = j;  }
				if( ix==i ){  b = j;  }
			}
			if( a>=0 && b>=0 ){
				if( a>b ){  j = a;  a = b;  b = j;  }
				for( j=a; j<=b; j++ ){
					ix = vis[j];
					if( side_nodes[ix].parent==n.parent && side_nodes[ix].key!="all" ){  keys.push( side_nodes[ix].key );  }
				}
				side_set_sel( keys );
				side_anchor = n.key;
				return;
			}
		}
		if( evt.ctrlKey || evt.metaKey ){
			var next = side_sel.slice();
			var at = next.indexOf( n.key );
			if( at>=0 ){  next.splice( at, 1 );  }
			else{  next.push( n.key );  }
			side_set_sel( next );
			side_anchor = n.key;
			return;
		}
		side_set_sel( [ n.key ] );
	});

	$("#lib_side_tree").on("contextmenu", ".lib_sn", function(evt)
	{
		evt.preventDefault();
		if( !side_opts.on_context ){  return;  }
		var n = side_nodes[ parseInt( $(this).data("i"), 10 ) ];
		if( !n ){  return;  }
		side_opts.on_context( n, side_mode, evt );
	});

	$("#lib_side_drag").on("mousedown", function(evt)
	{
		if( evt.which!==1 || side_off ){  return;  }
		evt.preventDefault();
		side_drag = { x: evt.clientX, w: side_w };
	});
	
	$(document).on("mousemove", function(evt)
	{
		if( !side_drag ){  return;  }
		side_w = side_drag.w + (evt.clientX - side_drag.x);
		side_place();
	});
	
	$(document).on("mouseup", function()
	{
		if( !side_drag ){  return;  }
		side_drag = null;
		side_save_pref();
	});
	
	$(window).on("resize", function()
	{
		if( !side_off ){  side_place();  }
	});
}
